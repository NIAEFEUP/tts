import type { AuthUser } from '@/core/auth/user'
import type { EnrollmentRepository, StudentEnrollment } from '@/domain/ports/enrollment.repository'
import type {
  StudentCourseMetadata,
  StudentCourseMetadataRepository,
} from '@/domain/ports/student-course-metadata.repository'
import type { StudentPhoto, StudentPhotoResult, StudentPhotoSource } from '@/domain/ports/student-photo.source'
import { createApp } from '@/main'

import { createFakeSessions, createFakeUserDirectory } from './auth-test-utils'
import { createGet } from './user-test-utils'

// Harness for the `/v1/students/*` route tests, on top of `createGet`.
//
// Student NMECs are bare digits, as in `User.id`; `normalizeNmec` maps the
// `up…` form onto them.

const student = (id: string, name: string, role: AuthUser['role'] = 'USER'): AuthUser => ({
  id,
  name,
  email: `up${id}@up.pt`,
  role,
})

export const VIEWER = student('202000001', 'Vera Viewer')
export const CLASSMATE = student('202000002', 'Carlos Classmate')
export const STRANGER = student('202000003', 'Sara Stranger')
export const STUDENT_ADMIN = student('202000004', 'Ana Admin', 'ADMIN')

/** One enrollment in `(occurrenceId, year)`, in a class named after `classId`. */
export function enrollmentIn(occurrenceId: number, year: number, classId: number): StudentEnrollment {
  return {
    occurrence: {
      id: occurrenceId,
      year,
      semester: 1,
      url: `https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=${occurrenceId}`,
      courseUnit: { id: occurrenceId, acronym: `UC${occurrenceId}`, name: `Unit ${occurrenceId}` },
    },
    class: { id: classId, name: `1LEIC0${classId}`, vacancies: null, slots: [] },
  }
}

/**
 * Enrollments by student. `sharesOccurrence` compares `(id, year)` pairs like
 * the real repository, and every call is recorded so a test can assert that
 * the admin and self shortcuts never reach it.
 */
export function createFakeEnrollments(byUser: Record<string, StudentEnrollment[]>) {
  const sharesOccurrenceCalls: Array<[string, string]> = []
  const keys = (userId: string) => (byUser[userId] ?? []).map(({ occurrence }) => `${occurrence.id}:${occurrence.year}`)

  const repository: EnrollmentRepository = {
    findByUserId: async (userId) => byUser[userId] ?? [],
    sharesOccurrence: async (userIdA, userIdB) => {
      sharesOccurrenceCalls.push([userIdA, userIdB])
      const a = new Set(keys(userIdA))
      return keys(userIdB).some((key) => a.has(key))
    },
    isEnrolledInOccurrence: async (userId, occurrenceId, occurrenceYear) =>
      keys(userId).includes(`${occurrenceId}:${occurrenceYear}`),
    isEnrolledInClass: async (userId, classId) =>
      (byUser[userId] ?? []).some((enrollment) => enrollment.class.id === classId),
    findClassIdsByUserId: async (userId) => (byUser[userId] ?? []).map((enrollment) => enrollment.class.id),
    replaceForUser: async () => ({ kind: 'replaced', written: 0 }),
    getSyncState: async () => ({ initialized: true, syncedAt: Date.now() }),
    refreshForUser: async () => ({ kind: 'replaced', written: 0 }),
    fillForUserIfEmpty: async () => ({ kind: 'skipped' }),
  }

  return { repository, sharesOccurrenceCalls }
}

export function createFakeStudentCourseMetadata(
  rows: Array<StudentCourseMetadata & { nmec: string }>,
): StudentCourseMetadataRepository {
  const state = rows.map((row) => ({ ...row }))

  return {
    find: async (nmec, courseId) => {
      const row = state.find((candidate) => candidate.nmec === nmec && candidate.courseId === courseId)
      return row ? { courseId: row.courseId, festId: row.festId } : null
    },
    replaceForStudent: async (nmec, next) => {
      for (let index = state.length - 1; index >= 0; index--) {
        if (state[index]!.nmec === nmec) state.splice(index, 1)
      }
      const unique = new Map(next.map((row) => [row.courseId, row] as const))
      for (const row of unique.values()) state.push({ nmec, courseId: row.courseId, festId: row.festId })
      return { written: unique.size }
    },
  }
}

export const STUDENT_PHOTO: StudentPhoto = {
  bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
  contentType: 'image/jpeg',
}

type FakeStudentPhotoOptions = {
  result?: StudentPhotoResult | ((nmec: string) => StudentPhotoResult)
}

/** Fake photo source that records every requested NMEC. */
export function createFakeStudentPhotoSource({
  result = { kind: 'ok', photo: STUDENT_PHOTO },
}: FakeStudentPhotoOptions = {}) {
  const requests: string[] = []
  const source: StudentPhotoSource = {
    fetchPhoto: async (nmec) => {
      requests.push(nmec)
      return typeof result === 'function' ? result(nmec) : result
    },
  }

  return { source, requests }
}

type StudentsAppOptions = {
  /** The signed-in caller. */
  viewer?: AuthUser
  /** Every student that exists. Defaults to the four fixtures above. */
  users?: AuthUser[]
  enrollments?: EnrollmentRepository
  metadata?: StudentCourseMetadataRepository
  photos?: StudentPhotoSource
}

export function createStudentsApp({
  viewer = VIEWER,
  users = [VIEWER, CLASSMATE, STRANGER, STUDENT_ADMIN],
  enrollments = createFakeEnrollments({}).repository,
  metadata = createFakeStudentCourseMetadata([]),
  photos = createFakeStudentPhotoSource().source,
}: StudentsAppOptions = {}) {
  const app = createApp({
    studentPhotos: photos,
    repositories: {
      userRepository: createFakeUserDirectory(users),
      enrollmentRepository: enrollments,
      studentCourseMetadataRepository: metadata,
      sessionRepository: createFakeSessions(viewer),
    },
  })

  return { app, get: createGet(app) }
}

/** Error bodies of the `/v1/students` routes, so tests assert shapes, not literals. */
export { FORBIDDEN_BODY } from './http-test-utils'
export const studentNotFoundBody = (nmec: string) => ({
  error: `Student ${nmec} not found`,
  code: 'student-not-found',
})
