import { Elysia } from 'elysia'

import { createGetActiveTerm } from '@/application/use-cases/config/active-term'
import type { SettingsRepository } from '@/domain/ports/settings.repository'
import { apiDetail } from '@/interface/openapi/operation'
import { openApiModels } from '@/interface/openapi/models'
import { activeTermEnvelopeSchema } from './config.schemas'

// Public runtime configuration (no session): the frontend reads the active
// term before it requests any catalog data, so it and the schedule sync always
// agree on which year/semester is being served.

type ConfigDependencies = {
  decorator: { repositories: { settingsRepository: SettingsRepository } }
  store: {}
  derive: {}
  resolve: {}
}

export const configRoutes = new Elysia<'/v1/config', ConfigDependencies>({ prefix: '/v1/config' })
  .model(openApiModels)
  .get(
    '/',
    async ({ repositories }) => {
      const getActiveTerm = createGetActiveTerm({ settings: repositories.settingsRepository })
      return { activeTerm: await getActiveTerm() }
    },
    {
      response: { 200: activeTermEnvelopeSchema, 500: 'ApiError' },
      detail: apiDetail({
        tag: 'config',
        summary: 'Get the active academic term',
        operationId: 'getActiveTerm',
        public: true,
      }),
    },
  )
