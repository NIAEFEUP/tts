import { Elysia, t } from 'elysia'

import { createGetSchedule } from '@/application/use-cases/schedule/get-schedule'
import type { EnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import { scheduleEntrySchema } from './schemas'
import { httpError } from '@/interface/errors/errors'
import { allowsAutoSync } from '@/interface/middleware/auto-sync-guard'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'

export type ScheduleRoutesDeps = {
  sessions: SessionRepository
  ensureEnrollments: EnsureEnrollments
}

type ScheduleRoutesContext = {
  decorator: { repositories: { enrollmentRepository: EnrollmentRepository } }
  store: {}
  derive: {}
  resolve: {}
}

export const scheduleRoutes = ({ sessions, ensureEnrollments }: ScheduleRoutesDeps) =>
  new Elysia<'/v1/users/me', ScheduleRoutesContext>({ prefix: '/v1/users/me' })
    .model(openApiModels)
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .get(
      '/schedule',
      ({ user, repositories, request }) => {
        if (!user) throw httpError.unauthorized()
        const getSchedule = createGetSchedule({
          enrollments: repositories.enrollmentRepository,
          ensureEnrollments: allowsAutoSync(request) ? ensureEnrollments : undefined,
        })
        return getSchedule(user.id)
      },
      {
        response: { 200: t.Array(scheduleEntrySchema), 401: 'ApiError' },
        detail: apiDetail({ tag: 'me', summary: 'Get my class schedule', operationId: 'getMySchedule' }),
      },
    )
