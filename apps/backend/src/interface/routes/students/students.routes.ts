import { Elysia, t } from 'elysia'

import { normalizeNmec } from '@/core/auth/nmec'
import { createGetStudentCourseMetadata } from '@/application/use-cases/students/get-student-course-metadata'
import { createGetStudentPhoto } from '@/application/use-cases/students/get-student-photo'
import { createGetStudentSchedule } from '@/application/use-cases/students/get-student-schedule'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { StudentCourseMetadataRepository } from '@/domain/ports/student-course-metadata.repository'
import type { StudentPhotoSource } from '@/domain/ports/student-photo.source'
import type { UserRepository } from '@/domain/ports/user.repository'
import { HttpError, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'
import { apiDetail } from '@/interface/openapi/operation'
import { scheduleEntrySchema } from '../users/schemas'
import { studentCourseMetadataSchema, studentProfileSchema } from './students.schemas'

// Student lookup. The profile, schedule and metadata routes first resolve
// `:nmec` to a student (404 when there is none), then check what the caller may
// see (403), so their check order is always 401 → 404 → 403. The photo route is
// 401-only: it proxies any NMEC (legacy parity, no User row required) and leaves
// unknown ids to Sigarra's placeholder. `up202012345` and `202012345` name the
// same student.

type StudentRoutesContext = {
  decorator: {
    repositories: {
      userRepository: UserRepository
      enrollmentRepository: EnrollmentRepository
      studentCourseMetadataRepository: StudentCourseMetadataRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export type StudentRoutesDeps = {
  sessions: SessionRepository
  photos: StudentPhotoSource
}

export const studentRoutes = ({ sessions, photos }: StudentRoutesDeps) => {
  const getStudentPhoto = createGetStudentPhoto({ photos })

  return (
    new Elysia<'/v1/students', StudentRoutesContext>({ prefix: '/v1/students' })
      .model({ ApiError: apiError })
      .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
      .derive({ as: 'scoped' }, ({ repositories }) => ({
        findStudent: async (nmec: string) => {
          const student = await repositories.userRepository.findById(normalizeNmec(nmec))
          if (!student) throw new HttpError('student-not-found', `Student ${nmec} not found`, 404)

          return student
        },
      }))
      // GET /v1/students/202012345 — public profile (name only), any signed-in user.
      .get(
        '/:nmec',
        async ({ params, findStudent }) => {
          const student = await findStudent(params.nmec)
          return { name: student.name }
        },
        {
          params: t.Object({ nmec: t.String() }),
          response: { 200: studentProfileSchema, 401: 'ApiError', 404: 'ApiError' },
          detail: apiDetail({ tag: 'students', summary: 'Get a student profile', operationId: 'getStudentProfile' }),
        },
      )
      // GET /v1/students/202012345/photo — proxies the Sigarra photo bytes.
      .get(
        '/:nmec/photo',
        async ({ params }) => {
          const result = await getStudentPhoto(params.nmec)
          if (result.kind === 'not-found') {
            throw new HttpError('student-not-found', `Student ${params.nmec} not found`, 404)
          }
          if (result.kind === 'unavailable') {
            throw new HttpError('student-photo-unavailable', 'Student photo is unavailable', 502)
          }

          return new Response(new Uint8Array(result.photo.bytes), {
            status: 200,
            headers: {
              'Content-Type': result.photo.contentType,
              'Cache-Control': 'private, max-age=3600',
            },
          })
        },
        {
          params: t.Object({ nmec: t.String() }),
          response: { 200: t.Any(), 401: 'ApiError', 404: 'ApiError', 502: 'ApiError' },
          detail: apiDetail({ tag: 'students', summary: 'Get a student photo', operationId: 'getStudentPhoto' }),
        },
      )
      // GET /v1/students/202012345/schedule — admins, the student, and students
      // who share an occurrence with them.
      .get(
        '/:nmec/schedule',
        async ({ params, user, findStudent, repositories }) => {
          if (!user) throw httpError.unauthorized()
          const student = await findStudent(params.nmec)

          const getStudentSchedule = createGetStudentSchedule({ enrollments: repositories.enrollmentRepository })
          const result = await getStudentSchedule(user, student.id)
          if (result.kind === 'forbidden') throw httpError.forbidden()

          return result.schedule
        },
        {
          params: t.Object({ nmec: t.String() }),
          response: { 200: t.Array(scheduleEntrySchema), 401: 'ApiError', 403: 'ApiError', 404: 'ApiError' },
          detail: apiDetail({
            tag: 'students',
            summary: "Get a student's class schedule",
            operationId: 'getStudentSchedule',
          }),
        },
      )
      // GET /v1/students/202012345/courses/22841/metadata — admins only.
      .get(
        '/:nmec/courses/:courseId/metadata',
        async ({ params, user, findStudent, repositories }) => {
          if (!user) throw httpError.unauthorized()
          const student = await findStudent(params.nmec)

          const getStudentCourseMetadata = createGetStudentCourseMetadata({
            metadata: repositories.studentCourseMetadataRepository,
          })
          const result = await getStudentCourseMetadata(user, student.id, params.courseId)
          if (result.kind === 'forbidden') throw httpError.forbidden()
          if (result.kind === 'not-found') {
            throw new HttpError(
              'student-course-metadata-not-found',
              `No metadata for student ${student.id} in course ${params.courseId}`,
              404,
            )
          }

          return result.metadata
        },
        {
          params: t.Object({ nmec: t.String(), courseId: t.Integer() }),
          response: { 200: studentCourseMetadataSchema, 401: 'ApiError', 403: 'ApiError', 404: 'ApiError' },
          detail: apiDetail({
            tag: 'students',
            summary: "Get a student's course metadata",
            operationId: 'getStudentCourseMetadata',
          }),
        },
      )
  )
}
