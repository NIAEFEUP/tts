import { normalizeNmec } from '@/core/auth/nmec'
import type { CourseRepository } from '@/domain/ports/course.repository'
import type {
  StudentCourseMetadataWrite,
  StudentCourseMetadataRepository,
} from '@/domain/ports/student-course-metadata.repository'
import type {
  StudentCourseEnrollment,
  StudentCourseMetadataSource,
} from '@/domain/ports/student-course-metadata.source'

export type SyncStudentCourseMetadataResult =
  | { kind: 'synced'; written: number; unmatched: StudentCourseEnrollment[] }
  | { kind: 'unavailable' }

export type SyncStudentCourseMetadata = (userId: string) => Promise<SyncStudentCourseMetadataResult>

export type SyncStudentCourseMetadataDeps = {
  source: StudentCourseMetadataSource
  courses: Pick<CourseRepository, 'findAll'>
  metadata: Pick<StudentCourseMetadataRepository, 'replaceForStudent'>
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase()
}

/**
 * Refreshes one student's `StudentCourseMetadata` cache from Sigarra's profile.
 *
 * Sigarra's profile identifies a course by faculty acronym + course name (its
 * course id changes every academic year, so it is not stored on the profile).
 * The local catalog can hold more than one annual `Course` row for the same
 * degree, so every matching local course gets the student's `festId`.
 *
 * Only a non-empty profile whose every course matches the local catalog is a
 * complete snapshot: it replaces the student's rows in one write. An empty
 * profile or any unmatched course leaves the existing cache untouched because
 * the profile cannot be fully reconciled. Profiles are refreshed sequentially
 * per student from fetch to commit, so an earlier slow refresh cannot overwrite
 * a newer one.
 */
export function createSyncStudentCourseMetadata({
  source,
  courses,
  metadata,
}: SyncStudentCourseMetadataDeps): SyncStudentCourseMetadata {
  const queues = new Map<string, Promise<unknown>>()

  async function syncOnce(userId: string): Promise<SyncStudentCourseMetadataResult> {
    const fetched = await source.fetchCourses(normalizeNmec(userId))
    if (fetched.kind === 'unavailable') return fetched
    if (fetched.courses.length === 0) return { kind: 'synced', written: 0, unmatched: [] }

    const catalog = await courses.findAll()
    const coursesByKey = new Map<string, Array<{ id: number }>>()
    for (const course of catalog) {
      for (const faculty of course.faculties) {
        const key = `${normalizeKey(faculty)}:${normalizeKey(course.name)}`
        const matches = coursesByKey.get(key)
        if (matches) matches.push(course)
        else coursesByKey.set(key, [course])
      }
    }

    const rowsByCourseId = new Map<number, StudentCourseMetadataWrite>()
    const unmatched: StudentCourseEnrollment[] = []
    for (const enrollment of fetched.courses) {
      const matches =
        coursesByKey.get(`${normalizeKey(enrollment.faculty)}:${normalizeKey(enrollment.courseName)}`) ?? []
      if (matches.length === 0) {
        unmatched.push(enrollment)
        continue
      }
      for (const course of matches) {
        rowsByCourseId.set(course.id, { courseId: course.id, festId: enrollment.festId })
      }
    }

    if (unmatched.length > 0) return { kind: 'synced', written: 0, unmatched }

    const result = await metadata.replaceForStudent(userId, [...rowsByCourseId.values()])
    return { kind: 'synced', written: result.written, unmatched: [] }
  }

  return async function syncStudentCourseMetadata(userId: string): Promise<SyncStudentCourseMetadataResult> {
    const previous = queues.get(userId) ?? Promise.resolve()
    const run = previous.catch(() => {}).then(() => syncOnce(userId))
    queues.set(userId, run)

    try {
      return await run
    } finally {
      if (queues.get(userId) === run) queues.delete(userId)
    }
  }
}
