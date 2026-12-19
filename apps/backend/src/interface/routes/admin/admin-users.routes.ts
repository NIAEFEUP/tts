import { Elysia, t } from 'elysia'

import { createChangeUserRole } from '@/application/use-cases/admin/change-user-role'
import { createListRoleChanges } from '@/application/use-cases/admin/list-role-changes'
import { createListUsers } from '@/application/use-cases/admin/list-users'
import { isSuperuser } from '@/core/auth/user'
import type { AdminUserRepository } from '@/domain/ports/admin-user.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { HttpError, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'
import { role } from '@/interface/routes/session/session.schemas'
import { toAdminUserResponse, toUserRoleChangeResponse } from '@/interface/routes/admin/admin-users.presenter'

type AdminUsersDependencies = {
  decorator: {
    repositories: {
      adminUserRepository: AdminUserRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export type AdminUsersRoutesDeps = {
  sessions: SessionRepository
}

const adminUserSchema = t.Object({
  id: t.String(),
  name: t.String(),
  email: t.Union([t.String(), t.Null()]),
  role,
  createdAt: t.String({ format: 'date-time' }),
})

const adminUserPageSchema = t.Object({
  users: t.Array(adminUserSchema),
  page: t.Integer(),
  pageSize: t.Integer(),
  total: t.Integer(),
  totalPages: t.Integer(),
})

const userRoleChangeSchema = t.Object({
  id: t.String(),
  changedBy: t.Object({ id: t.String(), name: t.String() }),
  fromRole: role,
  toRole: role,
  createdAt: t.String({ format: 'date-time' }),
})

const adminUsersQuerySchema = t.Object({
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  page_size: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 20 })),
  search: t.Optional(t.String()),
})

const roleChangesQuerySchema = t.Object({
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  page_size: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 20 })),
})

const userRoleChangePageSchema = t.Object({
  changes: t.Array(userRoleChangeSchema),
  page: t.Integer(),
  pageSize: t.Integer(),
  total: t.Integer(),
  totalPages: t.Integer(),
})

const adminUserParamsSchema = t.Object({
  id: t.String({ minLength: 1 }),
})

const changeUserRoleBodySchema = t.Object({
  role,
})

export const adminUsersRoutes = ({ sessions }: AdminUsersRoutesDeps) =>
  new Elysia<'/v1/admin/users', AdminUsersDependencies>({ prefix: '/v1/admin/users' })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    // Refuse signed-in non-superusers before Elysia validates the query/body,
    // so `USER`/`ADMIN` get the documented 403 even with invalid input. The
    // required-auth guard already answered anonymous requests with 401.
    .onTransform({ as: 'scoped' }, ({ user }) => {
      if (user && !isSuperuser(user)) throw httpError.forbidden()
    })
    .model({ ApiError: apiError })
    .get(
      '/',
      async ({ repositories, user, query }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const listUsers = createListUsers({ users: repositories.adminUserRepository })
        const page = await listUsers({
          page: query.page ?? 1,
          pageSize: query.page_size ?? 20,
          search: query.search,
        })
        return {
          ...page,
          users: page.users.map(toAdminUserResponse),
        }
      },
      {
        query: adminUsersQuerySchema,
        response: {
          200: adminUserPageSchema,
          401: 'ApiError',
          403: 'ApiError',
          422: 'ApiError',
        },
        detail: { tags: ['admin'], summary: 'List users' },
      },
    )
    .patch(
      '/:id/role',
      async ({ repositories, user, params, body }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const changeRole = createChangeUserRole({ users: repositories.adminUserRepository })
        const result = await changeRole({ actorId: user.id, targetUserId: params.id, role: body.role })

        switch (result.kind) {
          case 'ok':
            return toAdminUserResponse(result.user)
          case 'user-not-found':
            throw new HttpError('user-not-found', `User ${params.id} not found`, 404)
          case 'actor-not-superuser':
            throw httpError.forbidden()
          case 'self-role-change':
            throw new HttpError('cannot-change-own-role', 'You cannot change your own role', 403)
          case 'same-role':
            throw new HttpError('role-unchanged', `User ${params.id} already has role ${body.role}`, 409)
          case 'last-superuser':
            throw new HttpError('last-superuser', 'Cannot demote the last SUPERUSER', 409)
        }
      },
      {
        params: adminUserParamsSchema,
        body: changeUserRoleBodySchema,
        response: {
          200: adminUserSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: { tags: ['admin'], summary: 'Change a user role' },
      },
    )
    .get(
      '/:id/role-changes',
      async ({ repositories, user, params, query }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const listRoleChanges = createListRoleChanges({ users: repositories.adminUserRepository })
        const page = await listRoleChanges(params.id, {
          page: query.page ?? 1,
          pageSize: query.page_size ?? 20,
        })
        if (page === null) throw new HttpError('user-not-found', `User ${params.id} not found`, 404)

        return {
          ...page,
          changes: page.changes.map(toUserRoleChangeResponse),
        }
      },
      {
        params: adminUserParamsSchema,
        query: roleChangesQuerySchema,
        response: {
          200: userRoleChangePageSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          422: 'ApiError',
        },
        detail: { tags: ['admin'], summary: 'List a user role changes' },
      },
    )
