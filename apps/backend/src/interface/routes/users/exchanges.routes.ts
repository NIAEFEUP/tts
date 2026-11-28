import { Elysia, t } from 'elysia'

import type { ExchangeCycle, ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'
import { httpError } from '@/interface/errors/errors'
import { exchangeTypeSchema, offerStatusSchema, pageQuerySchema, pageSchema, toPageResponse } from '../exchange.schemas'

const exchangeItemSchema = t.Object({
  userId: t.String(),
  occurrenceId: t.Number(),
  occurrenceYear: t.Number(),
  fromClassId: t.Number(),
  toClassId: t.Number(),
  status: t.Union([t.Literal('PENDING'), t.Literal('ACCEPTED'), t.Literal('CANCELLED'), t.Literal('INVALID')]),
  acceptedAt: t.Union([t.String({ format: 'date-time' }), t.Null()]),
})

const exchangeCycleSchema = t.Object({
  id: t.String(),
  status: t.Union([t.Literal('PENDING'), t.Literal('ACCEPTED'), t.Literal('CANCELLED')]),
  adminState: t.Union([
    t.Literal('UNTREATED'),
    t.Literal('TREATED'),
    t.Literal('REJECTED'),
    t.Literal('AWAITING_INFORMATION'),
  ]),
  origin: t.Union([t.Literal('DIRECT'), t.Literal('MARKETPLACE'), t.Literal('URGENT'), t.Literal('AUTO_MATCH')]),
  // ISO strings, not t.Date(): JSON carries strings and t.Date() would make
  // Eden type them as Date objects.
  createdAt: t.String({ format: 'date-time' }),
  updatedAt: t.String({ format: 'date-time' }),
  items: t.Array(exchangeItemSchema),
})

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

function serializeCycle(cycle: ExchangeCycle) {
  return {
    ...cycle,
    createdAt: cycle.createdAt.toISOString(),
    updatedAt: cycle.updatedAt.toISOString(),
    items: cycle.items.map((item) => ({
      ...item,
      acceptedAt: item.acceptedAt?.toISOString() ?? null,
    })),
  }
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
        detail: { tags: ['users'], summary: 'List my exchange requests' },
      },
    )
