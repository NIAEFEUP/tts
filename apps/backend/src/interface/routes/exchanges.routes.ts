import { Elysia, t } from 'elysia'

import { isAdmin } from '@/core/auth/user'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { ErrorCode, HttpError, VALIDATION_ERROR_MESSAGE, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'
import {
  marketplaceTypeSchema,
  offerStatusSchema,
  pageQuerySchema,
  pageSchema,
  toPageResponse,
} from './exchange.schemas'

// GET /v1/exchanges?type=MARKETPLACE — browse other students' marketplace
// offers. Only MARKETPLACE is listable here: DIRECT and URGENT requests are
// private to their participants (URGENT carries a justification) and are read
// through GET /v1/users/me/exchanges instead.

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

// TypeBox reports a throw inside `Decode` as an unknown error (a 500), so the
// decoder raises the same 422 body a schema mismatch gets.
const invalidQuery = () => new HttpError(ErrorCode.validationError, VALIDATION_ERROR_MESSAGE, 422)

type ClassesFilterPairs = [acronym: string, classNames: string[]][]

const isClassesFilterPairs = (value: unknown): value is ClassesFilterPairs =>
  Array.isArray(value) &&
  value.every(
    (entry) =>
      Array.isArray(entry) &&
      entry.length === 2 &&
      typeof entry[0] === 'string' &&
      Array.isArray(entry[1]) &&
      entry[1].every((name) => typeof name === 'string'),
  )

// `classesFilter` is base64 of a JSON list of `[acronym, classNames]` pairs,
// the encoding the marketplace screen sends. Decoding in the schema means a
// malformed value is a 422 before the handler runs, like any other bad query.
const classesFilterSchema = t
  .Transform(t.String())
  .Decode((encoded): Record<string, string[]> => {
    let decoded: unknown
    try {
      decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
    } catch {
      throw invalidQuery()
    }
    if (!isClassesFilterPairs(decoded)) throw invalidQuery()
    return Object.fromEntries(decoded)
  })
  .Encode((filter) => Buffer.from(JSON.stringify(Object.entries(filter))).toString('base64'))

// Occurrence.id is a Postgres int4.
const MAX_OCCURRENCE_ID = 2147483647

// Comma-separated occurrence ids (the legacy name is kept for the frontend);
// empty means no filter.
const occurrenceIdsSchema = t
  .Transform(t.String({ pattern: '^([0-9]+(,[0-9]+)*)?$' }))
  .Decode((ids) => {
    if (ids === '') return []
    const parsed = ids.split(',').map(Number)
    if (parsed.some((id) => id > MAX_OCCURRENCE_ID)) throw invalidQuery()
    return parsed
  })
  .Encode((ids) => ids.join(','))

type ExchangesRoutesDeps = {
  decorator: { repositories: { exchangeRepository: ExchangeRepository } }
  store: {}
  derive: {}
  resolve: {}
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
          // Admins see every offer, without being enrolled in its destination class.
          onlyTakeable: !isAdmin(user),
          status: query.status ?? 'OPEN',
          occurrenceId: query.occurrence,
          occurrenceIds: query.courseUnitNameFilter ?? [],
          fromClassNames: query.classesFilter ?? {},
          page: query.page ?? 1,
          limit: query.limit ?? 10,
        })

        return toPageResponse(result, (offer) => ({ ...offer, createdAt: offer.createdAt.toISOString() }))
      },
      {
        query: t.Object({
          type: marketplaceTypeSchema,
          status: t.Optional(offerStatusSchema),
          occurrence: t.Optional(t.Integer({ maximum: MAX_OCCURRENCE_ID })),
          courseUnitNameFilter: t.Optional(occurrenceIdsSchema),
          classesFilter: t.Optional(classesFilterSchema),
          ...pageQuerySchema,
        }),
        response: { 200: pageSchema(marketplaceOfferSchema), 401: 'ApiError', 422: 'ApiError' },
        detail: { tags: ['exchanges'], summary: 'Browse marketplace offers' },
      },
    )
