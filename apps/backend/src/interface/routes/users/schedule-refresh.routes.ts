import { Elysia, t } from 'elysia'

import { createRefreshSchedule } from '@/application/use-cases/schedule/refresh-schedule'
import { createSyncStudentCourseMetadata } from '@/application/use-cases/students/sync-student-course-metadata'
import type { CourseRepository } from '@/domain/ports/course.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { StudentCourseMetadataRepository } from '@/domain/ports/student-course-metadata.repository'
import type { StudentCourseMetadataSource } from '@/domain/ports/student-course-metadata.source'
import { HttpError, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'

export type ScheduleRefreshRoutesDeps = {
  sessions: SessionRepository
  sync: ScheduleSync
  studentCourseMetadataSync?: StudentCourseMetadataSource
}

type ScheduleRefreshContext = {
  decorator: {
    repositories: {
      enrollmentRepository: EnrollmentRepository
      courseRepository: CourseRepository
      studentCourseMetadataRepository: StudentCourseMetadataRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export const scheduleRefreshRoutes = ({ sessions, sync, studentCourseMetadataSync }: ScheduleRefreshRoutesDeps) =>
  new Elysia<'/v1/users/me', ScheduleRefreshContext>({ prefix: '/v1/users/me' })
    .model({ ApiError: t.Object({ error: t.String(), code: t.String() }) })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .put(
      '/schedule/refresh',
      async ({ user, repositories }) => {
        if (!user) throw httpError.unauthorized()
        const metadata = studentCourseMetadataSync
          ? createSyncStudentCourseMetadata({
              source: studentCourseMetadataSync,
              courses: repositories.courseRepository,
              metadata: repositories.studentCourseMetadataRepository,
            })
          : undefined
        const refresh = createRefreshSchedule({
          sync,
          enrollments: repositories.enrollmentRepository,
          metadata,
        })
        const result = await refresh(user.id)

        if (result.kind === 'missing-classes') {
          const classes = result.missing
            .map(({ className, occurrenceId }) => `${className} (${occurrenceId})`)
            .join(', ')
          throw new HttpError(
            'schedule-classes-not-found',
            `Sigarra returned classes that are not in the local catalog: ${classes}. Sync the catalog and retry.`,
            409,
          )
        }

        return { refreshed: true, enrollmentCount: result.enrollmentCount }
      },
      {
        response: {
          200: t.Object({ refreshed: t.Boolean(), enrollmentCount: t.Number() }),
          401: 'ApiError',
          409: 'ApiError',
          500: 'ApiError',
        },
        detail: { tags: ['users'], summary: 'Refresh my Sigarra enrollments' },
      },
    )
