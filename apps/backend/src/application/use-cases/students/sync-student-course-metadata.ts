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
 * The whole profile is replaced for that student in one write, keeping the
 * cache free of courses the student no longer has. A failed profile fetch
 * returns `unavailable` without touching the current cache.
 */
export function createSyncStudentCourseMetadata({ source, courses, metadata }: SyncStudentCourseMetadataDeps) {
  return async function syncStudentCourseMetadata(userId: string): Promise<SyncStudentCourseMetadataResult> {
    const fetched = await source.fetchCourses(normalizeNmec(userId))
    if (fetched.kind === 'unavailable') return fetched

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

    const result = await metadata.replaceForStudent(userId, [...rowsByCourseId.values()])
    return { kind: 'synced', written: result.written, unmatched }
  }
}
