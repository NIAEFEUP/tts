import { Elysia, status, t } from 'elysia'

import { createCreateExchange } from '@/application/use-cases/exchange/create-exchange'
import type { CreateExchangeFailure } from '@/application/use-cases/exchange/create-exchange'
import { createGetExchange } from '@/application/use-cases/exchange/get-exchange'
import { isAdmin } from '@/core/auth/user'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'
import type { OccurrenceRepository } from '@/domain/ports/occurrence.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { ErrorCode, HttpError, VALIDATION_ERROR_MESSAGE, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'
import {
  MAX_INT4,
  MIN_INT4,
  createExchangeBodySchema,
  exchangeOfferSchema,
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

// Comma-separated occurrence ids (the legacy name is kept for the frontend);
// empty means no filter.
const occurrenceIdsSchema = t
  .Transform(t.String({ pattern: '^([0-9]+(,[0-9]+)*)?$' }))
  .Decode((ids) => {
    if (ids === '') return []
    const parsed = ids.split(',').map(Number)
    if (parsed.some((id) => id > MAX_INT4)) throw invalidQuery()
    return parsed
  })
  .Encode((ids) => ids.join(','))

type ExchangesRoutesDeps = {
  decorator: {
    repositories: {
      exchangeRepository: ExchangeRepository
      enrollmentRepository: EnrollmentRepository
      occurrenceRepository: OccurrenceRepository
      exchangePeriodsRepository: ExchangePeriodsRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

function serializeOffer(offer: ExchangeRequest) {
  return {
    id: offer.id,
    type: offer.type,
    status: offer.status,
    message: offer.message,
    occurrenceId: offer.occurrenceId,
    occurrenceYear: offer.occurrenceYear,
    fromClassId: offer.fromClassId,
    toClassId: offer.toClassId,
    createdAt: offer.createdAt.toISOString(),
  }
}

/** Turns a creation rule failure into the matching HTTP error. */
function toCreateHttpError(failure: CreateExchangeFailure): HttpError {
  switch (failure.kind) {
    case 'type-not-supported':
      return new HttpError('type-not-supported', 'Only MARKETPLACE and URGENT offers can be created here', 400)
    case 'foreign-user':
      return httpError.forbidden('An exchange offer can only be created for the session user')
    case 'invalid-class':
      return new HttpError(
        'invalid-class',
        'The move must leave one class and join another of the same occurrence',
        400,
      )
    case 'occurrence-not-found':
      return httpError.notFound('The occurrence was not found')
    case 'exchange-period-closed':
      return new HttpError('exchange-period-closed', 'The exchange period is closed for this occurrence', 400)
    case 'not-enrolled':
      return new HttpError('not-enrolled', 'You are not enrolled in the class you propose to leave', 400)
    case 'duplicate':
      return new HttpError('duplicate-request', 'An identical exchange offer is already open', 409)
  }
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
          occurrence: t.Optional(t.Integer({ minimum: MIN_INT4, maximum: MAX_INT4 })),
          courseUnitNameFilter: t.Optional(occurrenceIdsSchema),
          classesFilter: t.Optional(classesFilterSchema),
          ...pageQuerySchema,
        }),
        response: { 200: pageSchema(marketplaceOfferSchema), 401: 'ApiError', 422: 'ApiError' },
        detail: { tags: ['exchanges'], summary: 'Browse marketplace offers' },
      },
    )
    .post(
      '/',
      async ({ user, body, query, repositories }) => {
        if (!user) throw httpError.unauthorized()

        // Direct exchanges are a separate flow (#867); accept them in the
        // schema so this answers 400 rather than a schema-shaped 422.
        if (body.type === 'DIRECT') throw toCreateHttpError({ kind: 'type-not-supported' })

        const createExchange = createCreateExchange({
          exchanges: repositories.exchangeRepository,
          enrollments: repositories.enrollmentRepository,
          occurrences: repositories.occurrenceRepository,
          periods: repositories.exchangePeriodsRepository,
        })

        const result = await createExchange({
          creatorId: user.id,
          type: body.type,
          message: body.message ?? null,
          move: body.items[0],
          replace: query.replace === 'true',
        })
        if (result.kind !== 'ok') throw toCreateHttpError(result)

        return status(201, serializeOffer(result.offer))
      },
      {
        body: createExchangeBodySchema,
        query: t.Object({ replace: t.Optional(t.Union([t.Literal('true'), t.Literal('false')])) }),
        response: {
          201: exchangeOfferSchema,
          400: 'ApiError',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: { tags: ['exchanges'], summary: 'Create a marketplace or urgent offer' },
      },
    )
    .get(
      '/:id',
      async ({ user, params, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const getExchange = createGetExchange({ exchanges: repositories.exchangeRepository })
        const result = await getExchange(params.id, { id: user.id, isAdmin: isAdmin(user) })

        switch (result.kind) {
          case 'ok':
            return serializeOffer(result.offer)
          case 'not-found':
            throw httpError.notFound(`Exchange offer ${params.id} not found`)
          case 'forbidden':
            throw httpError.forbidden()
        }
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        response: { 200: exchangeOfferSchema, 401: 'ApiError', 403: 'ApiError', 404: 'ApiError' },
        detail: { tags: ['exchanges'], summary: 'Get one exchange offer' },
      },
    )
