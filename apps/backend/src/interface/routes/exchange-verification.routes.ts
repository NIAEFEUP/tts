import { Elysia, status, t } from 'elysia'

import { createVerifyFreshEnrollments } from '@/application/use-cases/exchange/enrollment-freshness'
import { createVerifyExchange } from '@/application/use-cases/exchange/verify-exchange'
import type { ClassRepository } from '@/domain/ports/class.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import { HttpError } from '@/interface/errors/errors'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'
import { toFreshnessHttpError } from '@/interface/routes/exchange-freshness.errors'

type ExchangeVerificationRoutesDeps = {
  decorator: {
    repositories: {
      exchangeRepository: ExchangeRepository
      classRepository: ClassRepository
      enrollmentRepository: EnrollmentRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export const exchangeVerificationRoutes = ({ sync }: { sync: ScheduleSync }) =>
  new Elysia<'/v1/exchanges', ExchangeVerificationRoutesDeps>({
    prefix: '/v1/exchanges',
  })
    .model(openApiModels)
    .post(
      '/verify',
      async ({ body, repositories, set }) => {
        set.headers['cache-control'] = 'no-store'
        const verifyExchange = createVerifyExchange({
          exchanges: repositories.exchangeRepository,
          verifyFreshEnrollments: createVerifyFreshEnrollments({
            sync,
            classes: repositories.classRepository,
            enrollments: repositories.enrollmentRepository,
          }),
        })
        const result = await verifyExchange(body.token)

        switch (result.kind) {
          case 'verified':
            return { verified: true as const }
          case 'token-not-found':
            throw new HttpError('verification-token-not-found', 'The exchange verification token was not found', 404)
          case 'token-expired':
            return status(410, {
              error: 'The exchange verification token has expired',
              code: 'verification-token-expired',
              exchangeId: result.exchangeId,
              cycleId: result.cycleId,
            })
          case 'token-used':
            throw new HttpError('verification-token-used', 'This participation has already been confirmed', 409)
          case 'cycle-unavailable':
            throw new HttpError('verification-cycle-unavailable', 'This participation can no longer be confirmed', 409)
          case 'exchange-enrollment-stale':
          case 'schedule-classes-not-found':
          case 'sigarra-unavailable':
            throw toFreshnessHttpError(result)
        }
      },
      {
        body: t.Object({ token: t.String() }),
        response: {
          200: t.Object({ verified: t.Literal(true) }),
          404: 'ApiError',
          409: 'ApiError',
          410: t.Object({ error: t.String(), code: t.String(), exchangeId: t.String(), cycleId: t.String() }),
          422: 'ApiError',
          503: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchanges',
          summary: 'Confirm participation using an email link',
          operationId: 'verifyExchange',
          public: true,
        }),
      },
    )
