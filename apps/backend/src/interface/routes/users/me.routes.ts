import { Elysia } from 'elysia'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'
import { apiDetail } from '@/interface/openapi/operation'
import { currentUserProfile } from '../session/current-user.handler'
import { sessionUser } from '../session/session.schemas'

/** `/v1/users/me` — the authenticated user's profile. */
export const meRoutes = ({ sessions }: { sessions: SessionRepository }) =>
  new Elysia({ prefix: '/v1/users' })
    .model({ ApiError: apiError })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    .get('/me', currentUserProfile, {
      response: { 200: sessionUser, 401: 'ApiError' },
      detail: apiDetail({ tag: 'users', summary: 'Current user', operationId: 'getCurrentUser' }),
    })
