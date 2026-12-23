import { Elysia, t } from 'elysia'
import { createGetEligibleOccurrences } from '@/application/use-cases/schedule/get-eligible-occurrences'
import type { EnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type { EligibleOccurrenceRepository } from '@/domain/ports/eligible-occurrence.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { occurrenceWithUnitSchema } from '../catalog.schemas'
import { allowsAutoSync } from '@/interface/middleware/auto-sync-guard'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'
import { httpError } from '@/interface/errors/errors'

type EligibleOccurrenceRoutesDeps = {
  decorator: { repositories: { eligibleOccurrenceRepository: EligibleOccurrenceRepository } }
  store: {}
  derive: {}
  resolve: {}
}

export const eligibleOccurrencesRoutes = (sessions: SessionRepository, ensureEnrollments: EnsureEnrollments) =>
  new Elysia<'/v1/users/me', EligibleOccurrenceRoutesDeps>({ prefix: '/v1/users/me' })
    .model(openApiModels)
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .get(
      '/eligible-occurrences',
      ({ user, repositories, request }) => {
        if (!user) throw httpError.unauthorized()
        const getEligibleOccurrences = createGetEligibleOccurrences({
          eligibleOccurrences: repositories.eligibleOccurrenceRepository,
          ensureEnrollments: allowsAutoSync(request) ? ensureEnrollments : undefined,
        })
        return getEligibleOccurrences(user.id)
      },
      {
        response: { 200: t.Array(occurrenceWithUnitSchema), 401: 'ApiError' },
        detail: apiDetail({
          tag: 'me',
          summary: 'List occurrences I can exchange into',
          operationId: 'listEligibleOccurrences',
        }),
      },
    )
