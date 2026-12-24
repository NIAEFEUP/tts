import { Elysia } from 'elysia'

import { createSetActiveTerm } from '@/application/use-cases/config/active-term'
import { createGetActiveTermStatus } from '@/application/use-cases/config/get-active-term-status'
import type { CheckTermSchedules } from '@/application/use-cases/config/check-term-schedules'
import { isSuperuser } from '@/core/auth/user'
import type { OccurrenceRepository } from '@/domain/ports/occurrence.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { SettingsRepository } from '@/domain/ports/settings.repository'
import { HttpError, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiDetail } from '@/interface/openapi/operation'
import { openApiModels } from '@/interface/openapi/models'
import {
  activeTermEnvelopeSchema,
  adminActiveTermQuerySchema,
  adminActiveTermSchema,
  setActiveTermBodySchema,
  termScheduleCheckSchema,
} from '../config.schemas'

// Superuser control of the active term:
//
//   GET /v1/admin/config/term  - active term + catalog coverage for the active
//                                term, or for `?year=&semester=` when previewing
//   PUT /v1/admin/config/term  - set { year, semester }, recording who changed it
//
// No session gives 401 (auth middleware). A signed-in USER or ADMIN gets 403.
// The change takes effect without a deploy; the schedule sync reads the same row.

type AdminConfigDependencies = {
  decorator: {
    repositories: {
      settingsRepository: SettingsRepository
      occurrenceRepository: OccurrenceRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export type AdminConfigRoutesDeps = {
  sessions: SessionRepository
  checkTermSchedules?: CheckTermSchedules
}

export const adminConfigRoutes = ({ sessions, checkTermSchedules }: AdminConfigRoutesDeps) =>
  new Elysia<'/v1/admin/config', AdminConfigDependencies>({ prefix: '/v1/admin/config' })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .model(openApiModels)
    .get(
      '/term',
      async ({ repositories, user, query }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        if ((query.year === undefined) !== (query.semester === undefined)) {
          throw new HttpError('invalid-term-query', 'year and semester must be provided together', 400)
        }

        const getActiveTermStatus = createGetActiveTermStatus({
          settings: repositories.settingsRepository,
          occurrences: repositories.occurrenceRepository,
        })
        const preview =
          query.year !== undefined && query.semester !== undefined
            ? { year: query.year, semester: query.semester as 1 | 2 }
            : undefined
        return getActiveTermStatus(preview)
      },
      {
        query: adminActiveTermQuerySchema,
        response: {
          200: adminActiveTermSchema,
          400: 'ApiError',
          401: 'ApiError',
          403: 'ApiError',
          422: 'ApiError',
          500: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-config',
          summary: 'Get the active term and catalog coverage',
          operationId: 'adminGetActiveTermStatus',
        }),
      },
    )
    .put(
      '/term',
      async ({ repositories, user, body }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const setActiveTerm = createSetActiveTerm({ settings: repositories.settingsRepository })
        const activeTerm = await setActiveTerm({
          year: body.year,
          semester: body.semester,
          updatedBy: user.id,
        })
        return { activeTerm }
      },
      {
        body: setActiveTermBodySchema,
        response: {
          200: activeTermEnvelopeSchema,
          401: 'ApiError',
          403: 'ApiError',
          422: 'ApiError',
          500: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-config',
          summary: 'Set the active term',
          operationId: 'adminSetActiveTerm',
        }),
      },
    )
    .post(
      '/term/schedules/check',
      async ({ user, body }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()
        if (!checkTermSchedules) {
          throw new HttpError(
            'schedule-check-unavailable',
            'Sigarra service account is not configured on this server',
            503,
          )
        }

        return checkTermSchedules({ year: body.year, semester: body.semester })
      },
      {
        body: setActiveTermBodySchema,
        response: {
          200: termScheduleCheckSchema,
          401: 'ApiError',
          403: 'ApiError',
          422: 'ApiError',
          503: 'ApiError',
          500: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-config',
          summary: 'Check whether the term occurrences have published schedules',
          operationId: 'adminCheckTermSchedules',
        }),
      },
    )
