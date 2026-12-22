import { Elysia, status, t } from 'elysia'

import { createVerifyExchange } from '@/application/use-cases/exchange/verify-exchange'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import { HttpError } from '@/interface/errors/errors'
import { apiError } from '@/interface/middleware/error-handler'

type ExchangeVerificationRoutesDeps = {
  decorator: { repositories: { exchangeRepository: ExchangeRepository } }
  store: {}
  derive: {}
  resolve: {}
}

export const exchangeVerificationRoutes = new Elysia<'/v1/exchanges', ExchangeVerificationRoutesDeps>({
  prefix: '/v1/exchanges',
})
  .model({ ApiError: apiError })
  .post(
    '/verify',
    async ({ body, repositories, set }) => {
      set.headers['cache-control'] = 'no-store'
      const verifyExchange = createVerifyExchange({ exchanges: repositories.exchangeRepository })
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
      },
      detail: { tags: ['exchanges'], summary: 'Confirm participation using an email link' },
    },
  )
