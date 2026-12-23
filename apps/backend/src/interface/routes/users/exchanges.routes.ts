import { Elysia, t } from 'elysia'

import type { ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiDetail } from '@/interface/openapi/operation'
import { apiError } from '@/interface/middleware/error-handler'
import { httpError } from '@/interface/errors/errors'
import {
  exchangeCycleSchema,
  exchangeTypeSchema,
  offerStatusSchema,
  pageQuerySchema,
  pageSchema,
  serializeCycle,
  toPageResponse,
} from '../exchange.schemas'

const exchangeRequestSchema = t.Object({
  id: t.String(),
  creatorId: t.String(),
  targetUserId: t.Union([t.String(), t.Null()]),
  type: exchangeTypeSchema,
  // The offer lifecycle, not the legacy PENDING/ACCEPTED request status: those
  // moved to the cycle when exchange requests became offers (#966).
  status: offerStatusSchema,
  message: t.Union([t.String(), t.Null()]),
  occurrenceId: t.Number(),
  occurrenceYear: t.Number(),
  fromClassId: t.Number(),
  toClassId: t.Number(),
  createdAt: t.String({ format: 'date-time' }),
  updatedAt: t.String({ format: 'date-time' }),
  // Null while the offer is unclaimed: no cycle, no items.
  cycle: t.Union([exchangeCycleSchema, t.Null()]),
})

type ExchangeRoutesDeps = {
  decorator: { repositories: { exchangeRepository: ExchangeRepository } }
  store: {}
  derive: {}
  resolve: {}
}

function serializeExchange(exchange: ExchangeRequest) {
  return {
    ...exchange,
    createdAt: exchange.createdAt.toISOString(),
    updatedAt: exchange.updatedAt.toISOString(),
    cycle: exchange.cycle ? serializeCycle(exchange.cycle) : null,
  }
}

export const myExchangesRoutes = (sessions: SessionRepository) =>
  new Elysia<'/v1/users/me', ExchangeRoutesDeps>({ prefix: '/v1/users/me' })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .model({ ApiError: apiError })
    .get(
      '/exchanges',
      async ({ user, query, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const result = await repositories.exchangeRepository.findForUser(user.id, {
          role: query.role ?? 'all',
          status: query.status,
          type: query.type,
          page: query.page ?? 1,
          limit: query.limit ?? 10,
        })
        return toPageResponse(result, serializeExchange)
      },
      {
        query: t.Object({
          role: t.Optional(t.Union([t.Literal('sent'), t.Literal('received'), t.Literal('all')])),
          status: t.Optional(offerStatusSchema),
          type: t.Optional(exchangeTypeSchema),
          ...pageQuerySchema,
        }),
        response: { 200: pageSchema(exchangeRequestSchema), 401: 'ApiError' },
        detail: apiDetail({
          tag: 'users',
          summary: 'List my exchange requests',
          operationId: 'listMyExchangeRequests',
        }),
      },
    )
