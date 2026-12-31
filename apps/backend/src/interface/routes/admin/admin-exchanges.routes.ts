import { Elysia, status } from 'elysia'

import { createAcceptAdminExchange } from '@/application/use-cases/exchange/accept-admin-exchange'
import type { AcceptAdminExchangeResult } from '@/application/use-cases/exchange/accept-admin-exchange'
import { createAssignUrgentExchange } from '@/application/use-cases/exchange/assign-urgent-exchange'
import type { AssignUrgentExchangeFailure } from '@/application/use-cases/exchange/assign-urgent-exchange'
import { createVerifyFreshEnrollments } from '@/application/use-cases/exchange/enrollment-freshness'
import type { AuthUser } from '@/core/auth/user'
import { isAdmin } from '@/core/auth/user'
import type { AdminExchangeRepository } from '@/domain/ports/admin-exchange.repository'
import type { ClassRepository } from '@/domain/ports/class.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { UserRepository } from '@/domain/ports/user.repository'
import { HttpError, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'
import { toFreshnessHttpError } from '@/interface/routes/exchange-freshness.errors'
import { exchangeCycleSchema, serializeCycle } from '@/interface/routes/exchange.schemas'
import {
  adminExchangeDecisionQuerySchema,
  adminExchangeListQuerySchema,
  adminExchangeParamsSchema,
  adminMarketplaceQuerySchema,
  assignUrgentExchangeBodySchema,
  parseAdminExchangeStates,
} from '@/interface/validators/admin-exchange.validator'

import {
  adminExchangePageSchema,
  adminExchangeStatisticsSchema,
  adminMarketplacePageSchema,
} from './admin-exchange.schemas'
import { serializeAdminMarketplaceOffer, serializeAdminRequest } from './admin-exchange.presenter'

type AdminExchangeDependencies = {
  decorator: {
    repositories: {
      adminExchangeRepository: AdminExchangeRepository
      exchangeRepository: ExchangeRepository
      enrollmentRepository: EnrollmentRepository
      userRepository: UserRepository
      classRepository: ClassRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export type AdminExchangesRoutesDeps = {
  sessions: SessionRepository
  sync: ScheduleSync
}

function requireAdmin(user: AuthUser | null | undefined): asserts user is AuthUser {
  if (!user) throw httpError.unauthorized()
  if (!isAdmin(user)) throw httpError.forbidden()
}

/** Turns a cycle decision into its wire form, or the matching HTTP error. */
function toDecisionResponse(result: AcceptAdminExchangeResult, id: string) {
  switch (result.kind) {
    case 'ok':
      return serializeCycle(result.cycle)
    case 'not-found':
      throw httpError.notFound(`Exchange offer ${id} not found`)
    case 'forbidden':
      throw httpError.forbidden()
    case 'not-decidable':
      throw new HttpError('admin-state-final', `The admin decision on exchange ${id} is final`, 409)
    case 'no-pending-cycle':
      throw new HttpError('no-pending-cycle', `The offer ${id} has no pending exchange to decide`, 409)
    case 'cycle-changed':
      throw new HttpError('claim-changed', 'The claim on this offer changed; reload it and try again', 409)
    case 'invalid-items': {
      const moves = result.items.map((item) => `${item.userId}:${item.occurrenceId}/${item.occurrenceYear}`).join(', ')
      throw new HttpError('invalid-items', `Exchange ${id} has moves that are no longer valid: ${moves}`, 409)
    }
    case 'exchange-enrollment-stale':
    case 'schedule-classes-not-found':
    case 'sigarra-unavailable':
      throw toFreshnessHttpError(result)
  }
}

/** Assignment shares the claim flow's codes where the two do the same thing. */
function toAssignmentHttpError(failure: AssignUrgentExchangeFailure, id: string): HttpError {
  switch (failure.kind) {
    case 'not-found':
    case 'offer-not-found':
      return httpError.notFound(`Exchange offer ${id} not found`)
    case 'forbidden':
      return httpError.forbidden()
    case 'not-urgent':
    case 'origin-mismatch':
      return new HttpError('not-urgent', 'Only an URGENT offer can be assigned by an admin', 409)
    case 'already-materialised':
      return new HttpError('already-claimed', 'The offer has already been claimed or assigned', 409)
    case 'not-open':
    case 'offer-not-open':
      return new HttpError('offer-not-open', `The offer is ${failure.status} and can no longer be assigned`, 409)
    case 'self-participant':
      return new HttpError('own-offer', 'An urgent offer cannot be assigned to its creator', 400)
    case 'creator-not-enrolled':
      return new HttpError('creator-not-enrolled', 'The offer creator no longer holds the class they offered', 409)
    case 'second-participant-not-found':
      return httpError.notFound('The assigned student was not found')
    case 'second-participant-not-enrolled':
      return new HttpError('not-enrolled', 'The assigned student is not enrolled in the class the offer asks for', 400)
    case 'invalid-permutation':
      return new HttpError('invalid-permutation', 'The assignment is not a valid exchange', 400)
    case 'exchange-enrollment-stale':
    case 'schedule-classes-not-found':
    case 'sigarra-unavailable':
      return toFreshnessHttpError(failure)
  }
}

export const adminExchangesRoutes = ({ sessions, sync }: AdminExchangesRoutesDeps) =>
  new Elysia<'/v1/admin', AdminExchangeDependencies>({ prefix: '/v1/admin' })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    // Refuse signed-in non-admins before Elysia validates query/body/params.
    .onTransform({ as: 'scoped' }, ({ user }) => {
      if (user && !isAdmin(user)) throw httpError.forbidden()
    })
    .model({
      ...openApiModels,
      AdminExchangePage: adminExchangePageSchema,
      AdminExchangeStatistics: adminExchangeStatisticsSchema,
      AdminMarketplacePage: adminMarketplacePageSchema,
    })
    .get(
      '/exchanges',
      async ({ repositories, user, query }) => {
        requireAdmin(user)

        const page = await repositories.adminExchangeRepository.findForAdmin(user.id, {
          page: query.page ?? 1,
          pageSize: query.page_size ?? 20,
          type: query.type,
          status: query.status,
          adminState: query.adminState,
          activeCourse: query.activeCourse,
          activeCurricularYear: query.activeCurricularYear,
          activeStates: parseAdminExchangeStates(query.activeStates),
        })

        return { ...page, requests: page.requests.map(serializeAdminRequest) }
      },
      {
        query: adminExchangeListQuerySchema,
        response: {
          200: 'AdminExchangePage',
          400: 'ApiError',
          401: 'ApiError',
          403: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-exchanges',
          summary: 'List exchange requests in my occurrence scope',
          operationId: 'adminListExchanges',
        }),
      },
    )
    // Keep the static path before any `/exchanges/:id/...` route.
    .get(
      '/exchanges/statistics',
      async ({ repositories, user }) => {
        requireAdmin(user)

        return repositories.adminExchangeRepository.getStatisticsForAdmin(user.id)
      },
      {
        response: { 200: 'AdminExchangeStatistics', 401: 'ApiError', 403: 'ApiError' },
        detail: apiDetail({
          tag: 'admin-exchanges',
          summary: 'Exchange dashboard statistics in my occurrence scope',
          operationId: 'adminGetExchangeStatistics',
        }),
      },
    )
    .get(
      '/exchanges/marketplace',
      async ({ repositories, user, query }) => {
        requireAdmin(user)

        const page = await repositories.adminExchangeRepository.findMarketplaceForAdmin(user.id, {
          page: query.page ?? 1,
          pageSize: query.page_size ?? 20,
          status: query.status,
          activeCourse: query.activeCourse,
          activeCurricularYear: query.activeCurricularYear,
          activeStates: parseAdminExchangeStates(query.activeStates),
        })

        return { ...page, offers: page.offers.map(serializeAdminMarketplaceOffer) }
      },
      {
        query: adminMarketplaceQuerySchema,
        response: {
          200: 'AdminMarketplacePage',
          400: 'ApiError',
          401: 'ApiError',
          403: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-exchanges',
          summary: 'List marketplace offers in my occurrence scope',
          operationId: 'adminListMarketplaceOffers',
        }),
      },
    )
    .post(
      '/exchanges/:id/accept',
      async ({ repositories, user, params, query }) => {
        requireAdmin(user)

        const acceptAdminExchange = createAcceptAdminExchange({
          adminExchanges: repositories.adminExchangeRepository,
          verifyFreshEnrollments: createVerifyFreshEnrollments({
            sync,
            classes: repositories.classRepository,
            enrollments: repositories.enrollmentRepository,
          }),
        })
        const result = await acceptAdminExchange(user.id, params.id, query.cycleId)
        return toDecisionResponse(result, params.id)
      },
      {
        params: adminExchangeParamsSchema,
        query: adminExchangeDecisionQuerySchema,
        response: {
          200: exchangeCycleSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          503: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-exchanges',
          summary: 'Approve an exchange cycle after revalidating every move',
          operationId: 'adminApproveExchange',
        }),
      },
    )
    .post(
      '/exchanges/:id/reject',
      async ({ repositories, user, params, query }) => {
        requireAdmin(user)

        const result = await repositories.adminExchangeRepository.rejectForAdmin(user.id, params.id, query.cycleId)
        return toDecisionResponse(result, params.id)
      },
      {
        params: adminExchangeParamsSchema,
        query: adminExchangeDecisionQuerySchema,
        response: {
          200: exchangeCycleSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-exchanges',
          summary: 'Reject an exchange cycle',
          operationId: 'adminRejectExchange',
        }),
      },
    )
    .post(
      '/exchanges/:id/awaiting-information',
      async ({ repositories, user, params, query }) => {
        requireAdmin(user)

        const result = await repositories.adminExchangeRepository.markAwaitingInformationForAdmin(
          user.id,
          params.id,
          query.cycleId,
        )
        return toDecisionResponse(result, params.id)
      },
      {
        params: adminExchangeParamsSchema,
        query: adminExchangeDecisionQuerySchema,
        response: {
          200: exchangeCycleSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-exchanges',
          summary: 'Mark an exchange cycle as awaiting information',
          operationId: 'adminMarkExchangeAwaitingInformation',
        }),
      },
    )
    .post(
      '/exchanges/:id/assign',
      async ({ repositories, user, params, body }) => {
        requireAdmin(user)

        const assignUrgentExchange = createAssignUrgentExchange({
          adminExchanges: repositories.adminExchangeRepository,
          exchanges: repositories.exchangeRepository,
          enrollments: repositories.enrollmentRepository,
          users: repositories.userRepository,
          verifyFreshEnrollments: createVerifyFreshEnrollments({
            sync,
            classes: repositories.classRepository,
            enrollments: repositories.enrollmentRepository,
          }),
        })

        const result = await assignUrgentExchange(user.id, params.id, body.studentId)
        if (result.kind !== 'ok') throw toAssignmentHttpError(result, params.id)

        return status(201, serializeCycle(result.cycle))
      },
      {
        params: adminExchangeParamsSchema,
        body: assignUrgentExchangeBodySchema,
        response: {
          201: exchangeCycleSchema,
          400: 'ApiError',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
          503: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-exchanges',
          summary: 'Assign an urgent offer to a student',
          operationId: 'adminAssignUrgentOffer',
        }),
      },
    )
