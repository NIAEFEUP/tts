import { Elysia, t } from 'elysia'

import {
  createAcceptAdminEnrollmentRequest,
  createRejectAdminEnrollmentRequest,
} from '@/application/use-cases/admin-enrollment-requests/decide-admin-enrollment-request'
import type { EnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import { HttpError, httpError } from '@/interface/errors/errors'
import type {
  AdminEnrollmentRequestDecision,
  AdminEnrollmentRequestRepository,
} from '@/domain/ports/admin-enrollment-request.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { isAdmin } from '@/core/auth/user'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'
import {
  adminEnrollmentRequestListItemSchema,
  adminEnrollmentRequestSchema,
} from '@/interface/routes/enrollment-requests/enrollment-requests.schemas'
import {
  toAdminEnrollmentRequestListItemResponse,
  toAdminEnrollmentRequestResponse,
} from '@/interface/routes/enrollment-requests/enrollment-requests.presenter'
import {
  adminEnrollmentRequestParamsSchema,
  adminEnrollmentRequestQuerySchema,
  parseActiveStates,
} from '@/interface/validators/admin-enrollment-request.validator'

type AdminDependencies = {
  decorator: {
    repositories: {
      adminEnrollmentRequestRepository: AdminEnrollmentRequestRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export type AdminRoutesDeps = {
  sessions: SessionRepository
  ensureEnrollments: EnsureEnrollments
}

/** Turns a decision outcome into the response body, or the matching HTTP error. */
function toDecisionResponse(result: AdminEnrollmentRequestDecision, id: string) {
  switch (result.kind) {
    case 'ok':
      return toAdminEnrollmentRequestResponse(result.request)
    case 'not-found':
      throw new HttpError('enrollment-request-not-found', `Enrollment request ${id} not found`, 404)
    case 'forbidden':
      throw httpError.forbidden()
    case 'not-pending':
      throw new HttpError(
        'enrollment-request-not-pending',
        `Enrollment request ${id} cannot be decided: it was already decided or withdrawn`,
        409,
      )
    case 'occurrence-has-no-classes':
      throw new HttpError(
        'occurrence-has-no-classes',
        `Enrollment request ${id} cannot be accepted: an occurrence to enroll in has no classes`,
        409,
      )
    case 'schedule-classes-not-found': {
      const classes = result.missing.map(({ className, occurrenceId }) => `${className} (${occurrenceId})`).join(', ')
      const detail = classes ? `: ${classes}` : ''
      throw new HttpError(
        'schedule-classes-not-found',
        `Sigarra returned classes that are not in the local catalog${detail}. Sync the catalog and retry.`,
        409,
      )
    }
    case 'schedule-sync-failed':
      throw new HttpError(
        'schedule-sync-failed',
        `Enrollment request ${id} cannot be accepted: the student's schedule could not be initialized from Sigarra. Try again later.`,
        502,
      )
  }
}

export const adminEnrollmentRequestRoutes = ({ sessions, ensureEnrollments }: AdminRoutesDeps) =>
  new Elysia<'/v1/admin/enrollment-requests', AdminDependencies>({
    prefix: '/v1/admin/enrollment-requests',
  })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .model(openApiModels)
    .model({
      EnrollmentRequestPage: t.Object({
        requests: t.Array(adminEnrollmentRequestListItemSchema),
        page: t.Integer(),
        pageSize: t.Integer(),
        total: t.Integer(),
        totalPages: t.Integer(),
      }),
    })
    .get(
      '/',
      async ({ repositories, user, query }) => {
        if (!user) throw httpError.unauthorized()
        if (!isAdmin(user)) throw httpError.forbidden()

        const page = await repositories.adminEnrollmentRequestRepository.findForAdmin(
          user.id,
          {
            page: query.page ?? 1,
            pageSize: query.page_size ?? 20,
            activeCourse: query.activeCourse,
            activeCurricularYear: query.activeCurricularYear,
            activeStates: parseActiveStates(query.activeStates),
          },
          user.role === 'SUPERUSER',
        )

        return {
          ...page,
          requests: page.requests.map(toAdminEnrollmentRequestListItemResponse),
        }
      },
      {
        query: adminEnrollmentRequestQuerySchema,
        response: { 200: 'EnrollmentRequestPage', 400: 'ApiError', 401: 'ApiError', 403: 'ApiError', 422: 'ApiError' },
        detail: apiDetail({
          tag: 'admin-enrollment-requests',
          summary: 'List enrollment requests in my occurrence scope',
          operationId: 'adminListEnrollmentRequests',
        }),
      },
    )
    .post(
      '/:id/accept',
      async ({ repositories, user, params }) => {
        if (!user) throw httpError.unauthorized()
        if (!isAdmin(user)) throw httpError.forbidden()

        const acceptEnrollmentRequest = createAcceptAdminEnrollmentRequest({
          adminEnrollmentRequests: repositories.adminEnrollmentRequestRepository,
          ensureEnrollments,
        })
        const result = await acceptEnrollmentRequest(user.id, params.id)
        return toDecisionResponse(result, params.id)
      },
      {
        params: adminEnrollmentRequestParamsSchema,
        response: {
          200: adminEnrollmentRequestSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          502: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-enrollment-requests',
          summary: 'Accept an enrollment request',
          operationId: 'adminAcceptEnrollmentRequest',
        }),
      },
    )
    .post(
      '/:id/reject',
      async ({ repositories, user, params }) => {
        if (!user) throw httpError.unauthorized()
        if (!isAdmin(user)) throw httpError.forbidden()

        const rejectEnrollmentRequest = createRejectAdminEnrollmentRequest({
          adminEnrollmentRequests: repositories.adminEnrollmentRequestRepository,
          ensureEnrollments,
        })
        const result = await rejectEnrollmentRequest(user.id, params.id)
        return toDecisionResponse(result, params.id)
      },
      {
        params: adminEnrollmentRequestParamsSchema,
        response: {
          200: adminEnrollmentRequestSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-enrollment-requests',
          summary: 'Reject an enrollment request',
          operationId: 'adminRejectEnrollmentRequest',
        }),
      },
    )
