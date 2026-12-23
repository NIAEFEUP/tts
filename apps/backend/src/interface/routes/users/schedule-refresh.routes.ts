import { Elysia, t } from 'elysia'

import { createRefreshSchedule } from '@/application/use-cases/schedule/refresh-schedule'
import type { SyncStudentCourseMetadata } from '@/application/use-cases/students/sync-student-course-metadata'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { HttpError, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'

export type ScheduleRefreshRoutesDeps = {
  sessions: SessionRepository
  sync: ScheduleSync
  /** Built once at app start so its per-student queue spans requests. */
  refreshStudentCourseMetadata?: SyncStudentCourseMetadata
}

type ScheduleRefreshContext = {
  decorator: {
    repositories: {
      enrollmentRepository: EnrollmentRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export const scheduleRefreshRoutes = ({ sessions, sync, refreshStudentCourseMetadata }: ScheduleRefreshRoutesDeps) =>
  new Elysia<'/v1/users/me', ScheduleRefreshContext>({ prefix: '/v1/users/me' })
    .model(openApiModels)
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .put(
      '/schedule/refresh',
      async ({ user, repositories }) => {
        if (!user) throw httpError.unauthorized()
        const refresh = createRefreshSchedule({
          sync,
          enrollments: repositories.enrollmentRepository,
          metadata: refreshStudentCourseMetadata,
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
        detail: apiDetail({ tag: 'me', summary: 'Refresh my Sigarra enrollments', operationId: 'refreshSchedule' }),
      },
    )
