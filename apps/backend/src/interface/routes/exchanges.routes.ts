import { Elysia, status, t } from 'elysia'

import { createCreateExchange } from '@/application/use-cases/exchange/create-exchange'
import type { CreateExchangeFailure } from '@/application/use-cases/exchange/create-exchange'
import { createVerifyFreshEnrollments } from '@/application/use-cases/exchange/enrollment-freshness'
import { createCreateDirectExchange } from '@/application/use-cases/exchange/create-direct-exchange'
import type { CreateDirectExchangeFailure } from '@/application/use-cases/exchange/create-direct-exchange'
import { createGetRelatedExchanges } from '@/application/use-cases/exchange/get-related-exchanges'
import { createGetExchange } from '@/application/use-cases/exchange/get-exchange'
import { createClaimOffer } from '@/application/use-cases/exchange/claim-offer'
import type { ClaimOfferFailure } from '@/application/use-cases/exchange/claim-offer'
import { createCancelExchange } from '@/application/use-cases/exchange/cancel-exchange'
import type { CancelExchangeFailure } from '@/application/use-cases/exchange/cancel-exchange'
import { createAcceptExchange } from '@/application/use-cases/exchange/accept-exchange'
import type { AcceptExchangeFailure } from '@/application/use-cases/exchange/accept-exchange'
import { createWithdrawClaim } from '@/application/use-cases/exchange/withdraw-claim'
import type { WithdrawClaimFailure } from '@/application/use-cases/exchange/withdraw-claim'
import { createUpdateExchangeMessage } from '@/application/use-cases/exchange/update-exchange-message'
import type { UpdateExchangeMessageFailure } from '@/application/use-cases/exchange/update-exchange-message'
import { createRevalidateExchange } from '@/application/use-cases/exchange/revalidate-cycle'
import type { RevalidateExchangeFailure } from '@/application/use-cases/exchange/revalidate-cycle'
import { isAdmin } from '@/core/auth/user'
import type { ClassRepository } from '@/domain/ports/class.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'
import type { OccurrenceRepository } from '@/domain/ports/occurrence.repository'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { UserRepository } from '@/domain/ports/user.repository'
import { ErrorCode, HttpError, VALIDATION_ERROR_MESSAGE, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'
import { toFreshnessHttpError } from './exchange-freshness.errors'
import { MAX_INT4, MIN_INT4, occurrenceIdsSchema } from '@/interface/validators/occurrence-ids.validator'
import {
  createExchangeBodySchema,
  directExchangeSchema,
  exchangeCycleSchema,
  exchangeOfferSchema,
  exchangeTypeSchema,
  exchangeRevalidationSchema,
  marketplaceTypeSchema,
  offerStatusSchema,
  pageQuerySchema,
  pageSchema,
  serializeConflict,
  serializeCycle,
  toPageResponse,
  updateExchangeMessageBodySchema,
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

const relatedOfferSchema = t.Intersect([
  marketplaceOfferSchema,
  t.Object({
    type: exchangeTypeSchema,
    relation: t.Union([t.Literal('compatible'), t.Literal('conflicting')]),
  }),
])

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

type ExchangesRoutesDeps = {
  decorator: {
    repositories: {
      exchangeRepository: ExchangeRepository
      enrollmentRepository: EnrollmentRepository
      occurrenceRepository: OccurrenceRepository
      exchangePeriodsRepository: ExchangePeriodsRepository
      userRepository: UserRepository
      classRepository: ClassRepository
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
    case 'exchange-enrollment-stale':
    case 'schedule-classes-not-found':
    case 'sigarra-unavailable':
      return toFreshnessHttpError(failure)
    case 'duplicate':
      return new HttpError('duplicate-request', 'An identical exchange offer is already open', 409)
  }
}

/** A direct exchange: the flat offer plus the cycle holding every move. */
function serializeDirectExchange(offer: ExchangeRequest) {
  if (offer.targetUserId === null || offer.cycle === null) {
    throw new Error(`Direct exchange ${offer.id} has no target user or cycle`)
  }
  return { ...serializeOffer(offer), targetUserId: offer.targetUserId, cycle: serializeCycle(offer.cycle) }
}

/** Turns a direct exchange creation failure into the matching HTTP error. */
function toCreateDirectHttpError(failure: CreateDirectExchangeFailure): HttpError {
  switch (failure.kind) {
    case 'invalid-participants':
      return new HttpError(
        'invalid-participants',
        'A direct exchange must be between you and exactly one other student',
        400,
      )
    case 'participant-not-found':
      return httpError.notFound(`Student ${failure.userId} was not found`)
    case 'invalid-class':
      return new HttpError(
        'invalid-class',
        'Every move must leave one class and join another of the same occurrence',
        400,
      )
    case 'occurrence-not-found':
      return httpError.notFound(`Occurrence ${failure.occurrenceId}/${failure.occurrenceYear} was not found`)
    case 'invalid-permutation':
      return new HttpError(
        'invalid-permutation',
        'The moves are not a valid swap: every class given up must be taken by the other student',
        400,
      )
    case 'exchange-period-closed':
      return new HttpError(
        'exchange-period-closed',
        `The exchange period is closed for occurrence ${failure.occurrenceId}/${failure.occurrenceYear}`,
        400,
      )
    case 'not-enrolled':
      return new HttpError(
        'not-enrolled',
        `Student ${failure.userId} is not enrolled in class ${failure.classId}, which they would give up`,
        400,
      )
    case 'classes-overlap':
      return new HttpError(
        'classes-overlap',
        `The exchange would give student ${failure.userId} overlapping classes`,
        400,
      )
    case 'exchange-enrollment-stale':
    case 'schedule-classes-not-found':
    case 'sigarra-unavailable':
      return toFreshnessHttpError(failure)
    case 'duplicate':
      return failure.createdByOtherStudent
        ? new HttpError(
            'duplicate-request-by-other-student',
            'The other student already proposed this exchange; accept it in your received requests',
            409,
          )
        : new HttpError('duplicate-request', 'An identical direct exchange is already pending', 409)
  }
}

/** Turns a claim (cycle materialisation) failure into the matching HTTP error. */
function toClaimHttpError(failure: ClaimOfferFailure): HttpError {
  switch (failure.kind) {
    // A non-marketplace id answers like an unknown one.
    case 'forbidden':
      return httpError.forbidden()
    case 'offer-not-found':
    case 'origin-mismatch':
      return httpError.notFound('The exchange offer was not found')
    case 'exchange-period-closed':
      return new HttpError('exchange-period-closed', 'The exchange period is closed for this occurrence', 400)
    case 'second-participant-not-found':
      return httpError.notFound('The claiming user was not found')
    case 'offer-not-open':
      return new HttpError('offer-not-open', `The offer is ${failure.status} and can no longer be claimed`, 409)
    case 'already-materialised':
      return new HttpError('already-claimed', 'The offer has already been claimed', 409)
    case 'creator-not-enrolled':
      return new HttpError('creator-not-enrolled', 'The offer creator no longer holds the class they offered', 409)
    case 'self-participant':
      return new HttpError('own-offer', 'You cannot claim your own offer', 400)
    case 'second-participant-not-enrolled':
      return new HttpError('not-enrolled', 'You are not enrolled in the class the offer asks for', 400)
    case 'invalid-permutation':
      return new HttpError('invalid-permutation', 'The claimed swap is not a valid exchange', 400)
    case 'exchange-enrollment-stale':
    case 'schedule-classes-not-found':
    case 'sigarra-unavailable':
      return toFreshnessHttpError(failure)
  }
}

/** Turns a cancel failure into the matching HTTP error. */
function toCancelHttpError(failure: CancelExchangeFailure, id: string): HttpError {
  switch (failure.kind) {
    case 'not-found':
      return httpError.notFound(`Exchange offer ${id} not found`)
    case 'forbidden':
      return httpError.forbidden()
    case 'offer-closed':
      return new HttpError('offer-closed', `The offer is ${failure.status} and can no longer be cancelled`, 409)
    case 'cycle-accepted':
      return new HttpError('cycle-accepted', 'This exchange has already been accepted or approved', 409)
  }
}

const claimChanged = () =>
  new HttpError('claim-changed', 'The claim on this offer changed; reload it and try again', 409)

/** Names the swap the caller is acting on, so a claim that replaced it is left alone. */
const cycleQuerySchema = t.Object({ cycleId: t.Optional(t.String({ minLength: 1 })) })

/** Turns a withdraw-claim failure into the matching HTTP error. */
function toWithdrawClaimHttpError(failure: WithdrawClaimFailure, id: string): HttpError {
  switch (failure.kind) {
    case 'not-found':
      return httpError.notFound(`Exchange offer ${id} not found`)
    case 'forbidden':
      return httpError.forbidden()
    case 'claim-changed':
      return claimChanged()
    case 'no-pending-cycle':
      return new HttpError('no-pending-cycle', 'The offer has no pending exchange to withdraw', 409)
    case 'direct-exchange':
      return new HttpError('direct-exchange', 'A direct exchange has no claim to withdraw; cancel it instead', 409)
    case 'cycle-accepted':
      return new HttpError('cycle-accepted', 'This exchange has already been accepted or approved', 409)
  }
}

/** Turns a message-update failure into the matching HTTP error. */
function toUpdateMessageHttpError(failure: UpdateExchangeMessageFailure, id: string): HttpError {
  switch (failure.kind) {
    case 'not-found':
      return httpError.notFound(`Exchange offer ${id} not found`)
    case 'forbidden':
      return httpError.forbidden()
    case 'not-urgent':
      return new HttpError('not-urgent', 'Only an URGENT offer carries a justification to update', 409)
    case 'offer-not-open':
      return new HttpError(
        'offer-not-open',
        'The offer is no longer open; its justification can no longer be edited',
        409,
      )
  }
}

/** Turns an accept failure into the matching HTTP error. */
function toAcceptHttpError(failure: AcceptExchangeFailure, id: string): HttpError {
  switch (failure.kind) {
    case 'not-found':
      return httpError.notFound(`Exchange offer ${id} not found`)
    case 'forbidden':
      return httpError.forbidden()
    case 'no-pending-cycle':
      return new HttpError('no-pending-cycle', 'The offer has no pending exchange to accept', 409)
    case 'claim-changed':
      return claimChanged()
    case 'exchange-enrollment-stale':
    case 'schedule-classes-not-found':
    case 'sigarra-unavailable':
      return toFreshnessHttpError(failure)
  }
}

/** Turns a revalidation failure into the matching HTTP error. */
function toRevalidateHttpError(failure: RevalidateExchangeFailure, id: string): HttpError {
  switch (failure.kind) {
    case 'not-found':
      return httpError.notFound(`Exchange offer ${id} not found`)
    case 'forbidden':
      return httpError.forbidden()
    case 'no-pending-cycle':
      return new HttpError('no-pending-cycle', 'The offer has no pending exchange to revalidate', 409)
    case 'claim-changed':
      return claimChanged()
    case 'cycle-accepted':
      return new HttpError('cycle-accepted', 'This exchange has already been accepted or approved', 409)
    case 'exchange-enrollment-stale':
    case 'schedule-classes-not-found':
    case 'sigarra-unavailable':
      return toFreshnessHttpError(failure)
  }
}

export const exchangesRoutes = ({ sessions, sync }: { sessions: SessionRepository; sync: ScheduleSync }) =>
  new Elysia<'/v1/exchanges', ExchangesRoutesDeps>({ prefix: '/v1/exchanges' })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .model(openApiModels)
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
        detail: apiDetail({
          tag: 'exchanges',
          summary: 'Browse marketplace offers',
          operationId: 'listMarketplaceOffers',
        }),
      },
    )
    .post(
      '/',
      async ({ user, body, query, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const replace = query.replace === 'true'

        // A direct exchange is the one flow whose cycle exists from the start.
        if (body.type === 'DIRECT') {
          const createDirectExchange = createCreateDirectExchange({
            exchanges: repositories.exchangeRepository,
            enrollments: repositories.enrollmentRepository,
            occurrences: repositories.occurrenceRepository,
            periods: repositories.exchangePeriodsRepository,
            classes: repositories.classRepository,
            users: repositories.userRepository,
            verifyFreshEnrollments: createVerifyFreshEnrollments({
              sync,
              classes: repositories.classRepository,
              enrollments: repositories.enrollmentRepository,
            }),
          })

          const result = await createDirectExchange({ creatorId: user.id, items: body.items, replace })
          if (result.kind !== 'ok') throw toCreateDirectHttpError(result)

          return status(201, serializeDirectExchange(result.offer))
        }

        const createExchange = createCreateExchange({
          exchanges: repositories.exchangeRepository,
          enrollments: repositories.enrollmentRepository,
          occurrences: repositories.occurrenceRepository,
          periods: repositories.exchangePeriodsRepository,
          verifyFreshEnrollments: createVerifyFreshEnrollments({
            sync,
            classes: repositories.classRepository,
            enrollments: repositories.enrollmentRepository,
          }),
        })

        const result = await createExchange({
          creatorId: user.id,
          type: body.type,
          message: body.message ?? null,
          move: body.items[0],
          replace,
        })
        if (result.kind !== 'ok') throw toCreateHttpError(result)

        return status(201, serializeOffer(result.offer))
      },
      {
        body: createExchangeBodySchema,
        query: t.Object({ replace: t.Optional(t.Union([t.Literal('true'), t.Literal('false')])) }),
        response: {
          201: t.Union([directExchangeSchema, exchangeOfferSchema]),
          400: 'ApiError',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
          503: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchanges',
          summary: 'Create a direct exchange, or a marketplace or urgent offer',
          operationId: 'createExchange',
        }),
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
            return result.offer.type === 'DIRECT' ? serializeDirectExchange(result.offer) : serializeOffer(result.offer)
          case 'not-found':
            throw httpError.notFound(`Exchange offer ${params.id} not found`)
          case 'forbidden':
            throw httpError.forbidden()
        }
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        response: {
          200: t.Union([directExchangeSchema, exchangeOfferSchema]),
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
        },
        detail: apiDetail({ tag: 'exchanges', summary: 'Get one exchange offer', operationId: 'getExchange' }),
      },
    )
    .get(
      '/:id/related',
      async ({ user, params, query, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const getRelatedExchanges = createGetRelatedExchanges({
          exchanges: repositories.exchangeRepository,
          enrollments: repositories.enrollmentRepository,
        })
        const result = await getRelatedExchanges(
          params.id,
          { id: user.id, isAdmin: isAdmin(user) },
          { page: query.page ?? 1, limit: query.limit ?? 10 },
        )

        switch (result.kind) {
          case 'ok':
            return toPageResponse(result.offers, (offer) => ({ ...offer, createdAt: offer.createdAt.toISOString() }))
          case 'not-found':
            throw httpError.notFound(`Exchange offer ${params.id} not found`)
          case 'forbidden':
            throw httpError.forbidden()
        }
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        query: t.Object(pageQuerySchema),
        response: {
          200: pageSchema(relatedOfferSchema),
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchanges',
          summary: 'List compatible or conflicting offers',
          operationId: 'listRelatedExchanges',
        }),
      },
    )
    .put(
      '/:id/message',
      async ({ user, params, body, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const updateExchangeMessage = createUpdateExchangeMessage({ exchanges: repositories.exchangeRepository })
        const result = await updateExchangeMessage(params.id, user.id, body.message)
        if (result.kind !== 'ok') throw toUpdateMessageHttpError(result, params.id)

        return serializeOffer(result.offer)
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        body: updateExchangeMessageBodySchema,
        response: {
          200: exchangeOfferSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchanges',
          summary: 'Update the message of an urgent offer',
          operationId: 'updateExchangeMessage',
        }),
      },
    )
    .post(
      '/:id/claim',
      async ({ user, params, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const claimOffer = createClaimOffer({
          exchanges: repositories.exchangeRepository,
          enrollments: repositories.enrollmentRepository,
          users: repositories.userRepository,
          periods: repositories.exchangePeriodsRepository,
          verifyFreshEnrollments: createVerifyFreshEnrollments({
            sync,
            classes: repositories.classRepository,
            enrollments: repositories.enrollmentRepository,
          }),
        })

        const result = await claimOffer(params.id, user.id)
        if (result.kind !== 'ok') throw toClaimHttpError(result)

        return status(201, serializeCycle(result.cycle))
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        response: {
          201: exchangeCycleSchema,
          400: 'ApiError',
          401: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
          503: 'ApiError',
        },
        detail: apiDetail({ tag: 'exchanges', summary: 'Claim a marketplace offer', operationId: 'claimExchange' }),
      },
    )
    .delete(
      '/:id',
      async ({ user, params, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const cancelExchange = createCancelExchange({ exchanges: repositories.exchangeRepository })
        const result = await cancelExchange(params.id, { id: user.id, isAdmin: isAdmin(user) })
        if (result.kind !== 'ok') throw toCancelHttpError(result, params.id)

        return result.offer.type === 'DIRECT' ? serializeDirectExchange(result.offer) : serializeOffer(result.offer)
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        response: {
          200: t.Union([directExchangeSchema, exchangeOfferSchema]),
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({ tag: 'exchanges', summary: 'Cancel an exchange offer', operationId: 'cancelExchange' }),
      },
    )
    .delete(
      '/:id/claim',
      async ({ user, params, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const withdrawClaim = createWithdrawClaim({ exchanges: repositories.exchangeRepository })
        const result = await withdrawClaim(params.id, { id: user.id, isAdmin: isAdmin(user) })
        if (result.kind !== 'ok') throw toWithdrawClaimHttpError(result, params.id)

        return serializeOffer(result.offer)
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        response: {
          200: exchangeOfferSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchanges',
          summary: 'Withdraw the claim on an exchange offer',
          operationId: 'withdrawClaim',
        }),
      },
    )
    .post(
      '/:id/accept',
      async ({ user, params, query, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const acceptExchange = createAcceptExchange({
          exchanges: repositories.exchangeRepository,
          verifyFreshEnrollments: createVerifyFreshEnrollments({
            sync,
            classes: repositories.classRepository,
            enrollments: repositories.enrollmentRepository,
          }),
        })
        const result = await acceptExchange(params.id, user.id, query.cycleId)
        if (result.kind !== 'ok') throw toAcceptHttpError(result, params.id)

        return serializeCycle(result.cycle)
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        query: cycleQuerySchema,
        response: {
          200: exchangeCycleSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
          503: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchanges',
          summary: 'Accept my side of a claimed exchange',
          operationId: 'acceptExchange',
        }),
      },
    )
    .post(
      '/:id/revalidate',
      async ({ user, params, query, repositories }) => {
        if (!user) throw httpError.unauthorized()

        const revalidateExchange = createRevalidateExchange({
          exchanges: repositories.exchangeRepository,
          enrollments: repositories.enrollmentRepository,
          classes: repositories.classRepository,
          verifyFreshEnrollments: createVerifyFreshEnrollments({
            sync,
            classes: repositories.classRepository,
            enrollments: repositories.enrollmentRepository,
          }),
        })
        const result = await revalidateExchange(params.id, { id: user.id, isAdmin: isAdmin(user) }, query.cycleId)

        switch (result.kind) {
          case 'validated':
          case 'invalidated':
            return {
              valid: result.kind === 'validated',
              conflicts: result.conflicts.map(serializeConflict),
              cycle: serializeCycle(result.cycle),
            }
          default:
            throw toRevalidateHttpError(result, params.id)
        }
      },
      {
        params: t.Object({ id: t.String({ minLength: 1 }) }),
        query: cycleQuerySchema,
        response: {
          200: exchangeRevalidationSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
          503: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchanges',
          summary: 'Revalidate a claimed exchange against current enrollments',
          operationId: 'revalidateExchange',
        }),
      },
    )
