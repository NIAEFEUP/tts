import { Elysia, t } from 'elysia'

import { apiDetail } from '@/interface/openapi/operation'

// Response schema + `detail` so the OpenAPI plugin generates a documented
// operation (tag, summary, body) instead of a bare path.
export const healthRoutes = new Elysia({ prefix: '/health' }).get(
  '/',
  () => ({
    status: 'ok' as const,
  }),
  {
    response: { 200: t.Object({ status: t.Literal('ok') }) },
    detail: apiDetail({ tag: 'health', summary: 'Health check', operationId: 'getHealth', public: true }),
  },
)
