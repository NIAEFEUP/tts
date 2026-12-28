import { Elysia, status, t } from 'elysia'

import { createGetActiveTerm } from '@/application/use-cases/config/active-term'
import { createDeletePlannerState } from '@/application/use-cases/planner-state/delete-planner-state'
import { createGetPlannerState } from '@/application/use-cases/planner-state/get-planner-state'
import { createSavePlannerState } from '@/application/use-cases/planner-state/save-planner-state'
import type { PlannerState, PlannerStateRepository } from '@/domain/ports/planner-state.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { SettingsRepository } from '@/domain/ports/settings.repository'
import { MAX_ACTIVE_TERM_YEAR, MIN_ACTIVE_TERM_YEAR } from '@/domain/value-objects/active-term'
import { HttpError, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'

export type PlannerStateRoutesDeps = {
  sessions: SessionRepository
}

type PlannerStateRoutesContext = {
  decorator: {
    repositories: { plannerStateRepository: PlannerStateRepository; settingsRepository: SettingsRepository }
  }
  store: {}
  derive: {}
  resolve: {}
}

const plannerStateSchema = t.Object({
  year: t.Integer(),
  state: t.String(),
  updatedAt: t.String({ format: 'date-time' }),
})

/** Same range as the active term, which also bounds how many rows one student can store. */
const yearParams = t.Object({
  year: t.Integer({ minimum: MIN_ACTIVE_TERM_YEAR, maximum: MAX_ACTIVE_TERM_YEAR }),
})

/** In characters, not bytes. Room for every option of a planner (titles and picked classes), still bounded. */
const MAX_STATE_LENGTH = 64 * 1024

const toResponse = ({ year, state, updatedAt }: PlannerState) => ({
  year,
  state,
  updatedAt: updatedAt.toISOString(),
})

const notFound = (year: number) => new HttpError('planner-state-not-found', `No planner state saved for ${year}`, 404)

/**
 * `/v1/users/me/planner-state` — the planner state a student keeps across
 * devices, one per academic year. The state is an opaque string the frontend
 * owns; the backend stores it as sent and never reads it.
 */
export const plannerStateRoutes = ({ sessions }: PlannerStateRoutesDeps) =>
  new Elysia<'/v1/users/me', PlannerStateRoutesContext>({ prefix: '/v1/users/me' })
    .model(openApiModels)
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .get(
      '/planner-state',
      async ({ user, repositories }) => {
        if (!user) throw httpError.unauthorized()
        const getPlannerState = createGetPlannerState({
          plannerStates: repositories.plannerStateRepository,
          getActiveTerm: createGetActiveTerm({ settings: repositories.settingsRepository }),
        })

        const result = await getPlannerState(user.id)
        if (result.kind === 'not-found') throw notFound(result.year)
        return toResponse(result.plannerState)
      },
      {
        response: { 200: plannerStateSchema, 401: 'ApiError', 404: 'ApiError', 500: 'ApiError' },
        detail: apiDetail({
          tag: 'me',
          summary: 'Get my planner state for the active academic year',
          operationId: 'getMyCurrentPlannerState',
        }),
      },
    )
    .get(
      '/planner-state/:year',
      async ({ user, repositories, params }) => {
        if (!user) throw httpError.unauthorized()
        const getPlannerState = createGetPlannerState({
          plannerStates: repositories.plannerStateRepository,
          getActiveTerm: createGetActiveTerm({ settings: repositories.settingsRepository }),
        })

        const result = await getPlannerState(user.id, params.year)
        if (result.kind === 'not-found') throw notFound(result.year)
        return toResponse(result.plannerState)
      },
      {
        params: yearParams,
        response: { 200: plannerStateSchema, 401: 'ApiError', 404: 'ApiError', 422: 'ApiError' },
        detail: apiDetail({
          tag: 'me',
          summary: 'Get my planner state for an academic year',
          operationId: 'getMyPlannerState',
        }),
      },
    )
    .put(
      '/planner-state/:year',
      async ({ user, repositories, params, body }) => {
        if (!user) throw httpError.unauthorized()
        const savePlannerState = createSavePlannerState({ plannerStates: repositories.plannerStateRepository })

        return toResponse(await savePlannerState(user.id, params.year, body.state))
      },
      {
        params: yearParams,
        body: t.Object({ state: t.String({ minLength: 1, maxLength: MAX_STATE_LENGTH }) }),
        response: { 200: plannerStateSchema, 401: 'ApiError', 422: 'ApiError' },
        detail: apiDetail({
          tag: 'me',
          summary: 'Save my planner state for an academic year',
          operationId: 'saveMyPlannerState',
        }),
      },
    )
    .delete(
      '/planner-state/:year',
      async ({ user, repositories, params }) => {
        if (!user) throw httpError.unauthorized()
        const deletePlannerState = createDeletePlannerState({ plannerStates: repositories.plannerStateRepository })

        await deletePlannerState(user.id, params.year)
        return status(204)
      },
      {
        params: yearParams,
        response: { 204: t.Void(), 401: 'ApiError', 422: 'ApiError' },
        detail: apiDetail({
          tag: 'me',
          summary: 'Clear my planner state for an academic year',
          operationId: 'deleteMyPlannerState',
        }),
      },
    )
