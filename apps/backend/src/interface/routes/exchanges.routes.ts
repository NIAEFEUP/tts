import { Elysia, t } from 'elysia'

import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { ErrorCode, HttpError, VALIDATION_ERROR_MESSAGE, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'

// GET /v1/exchanges?type=MARKETPLACE — browse other students' marketplace
// offers. Only MARKETPLACE is listable here: DIRECT and URGENT requests are
// private to their participants (URGENT carries a justification) and are read
// through GET /v1/users/me/exchanges instead.

const offerStatusSchema = t.Union([
  t.Literal('OPEN'),
  t.Literal('MATCHED'),
  t.Literal('CANCELLED'),
  t.Literal('EXPIRED'),
])

const marketplaceOfferSchema = t.Object({
  id: t.String(),
  creator: t.Object({ id: t.String(), name: t.String() }),
  status: offerStatusSchema,
  occurrenceId: t.Number(),
  occurrenceYear: t.Number(),
  fromClassId: t.Number(),
  toClassId: t.Number(),
  // ISO string, not t.Date(): JSON carries strings and t.Date() would make
  // Eden type it as a Date.
  createdAt: t.String({ format: 'date-time' }),
})

const marketplacePageSchema = t.Object({
  page: t.Object({
    current: t.Number(),
    has_next: t.Boolean(),
    has_previous: t.Boolean(),
  }),
  data: t.Array(marketplaceOfferSchema),
})

type ExchangesRoutesDeps = {
  decorator: { repositories: { exchangeRepository: ExchangeRepository } }
  store: {}
  derive: {}
  resolve: {}
}

const invalidFilter = () => new HttpError(ErrorCode.validationError, VALIDATION_ERROR_MESSAGE, 422)

/**
 * Decodes `classesFilter`: base64 of a JSON list of `[acronym, classNames]`
 * pairs, the encoding the marketplace screen sends (an object of the same
 * pairs is accepted too, as legacy did). Anything else is a 422.
 */
export function parseClassesFilter(encoded: string | undefined): Record<string, string[]> {
  if (!encoded) return {}

  let decoded: unknown
  try {
    decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
  } catch {
    throw invalidFilter()
  }

  const entries = Array.isArray(decoded)
    ? decoded
    : decoded && typeof decoded === 'object'
      ? Object.entries(decoded)
      : null
  const isPair = (entry: unknown): entry is [string, string[]] =>
    Array.isArray(entry) &&
    entry.length === 2 &&
    typeof entry[0] === 'string' &&
    Array.isArray(entry[1]) &&
    entry[1].every((name) => typeof name === 'string')
  if (!entries || !entries.every(isPair)) throw invalidFilter()

  return Object.fromEntries(entries)
}

export const exchangesRoutes = (sessions: SessionRepository) =>
  new Elysia<'/v1/exchanges', ExchangesRoutesDeps>({ prefix: '/v1/exchanges' })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .model({ ApiError: apiError })
    .get(
      '/',
      async ({ user, query, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const result = await repositories.exchangeRepository.findMarketplace({
          viewerId: user.id,
          status: query.status ?? 'OPEN',
          occurrenceId: query.occurrence,
          // The legacy name is kept for the frontend; the ids are occurrence ids.
          occurrenceIds: query.courseUnitNameFilter ? query.courseUnitNameFilter.split(',').map(Number) : [],
          fromClassNames: parseClassesFilter(query.classesFilter),
          page: query.page ?? 1,
          limit: query.limit ?? 10,
        })

        return {
          page: {
            current: result.current,
            has_next: result.hasNext,
            has_previous: result.hasPrevious,
          },
          data: result.data.map((offer) => ({ ...offer, createdAt: offer.createdAt.toISOString() })),
        }
      },
      {
        query: t.Object({
          type: t.Literal('MARKETPLACE'),
          status: t.Optional(offerStatusSchema),
          occurrence: t.Optional(t.Integer()),
          // Comma-separated occurrence ids; empty means no filter.
          courseUnitNameFilter: t.Optional(t.String({ pattern: '^([0-9]+(,[0-9]+)*)?$' })),
          classesFilter: t.Optional(t.String()),
          page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
          limit: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 10 })),
        }),
        response: { 200: marketplacePageSchema, 401: 'ApiError', 422: 'ApiError' },
        detail: { tags: ['exchanges'], summary: 'Browse marketplace offers' },
      },
    )
