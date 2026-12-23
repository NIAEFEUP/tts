import { Elysia, status, t } from 'elysia'

import { createChangeUserRole } from '@/application/use-cases/admin/change-user-role'
import { createGrantCourseScope, createRevokeCourseScope } from '@/application/use-cases/admin/course-scope'
import { createGetUserScopes } from '@/application/use-cases/admin/get-user-scopes'
import { createListUserChanges } from '@/application/use-cases/admin/list-user-changes'
import { createListUsers } from '@/application/use-cases/admin/list-users'
import { createGrantOccurrenceScope, createRevokeOccurrenceScope } from '@/application/use-cases/admin/occurrence-scope'
import { isSuperuser, type UserRole } from '@/core/auth/user'
import type { AdminUserRepository, UserScopeMutationOutcome } from '@/domain/ports/admin-user.repository'
import type { AdminRepository } from '@/domain/ports/admin.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { HttpError, httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'
import { apiDetail } from '@/interface/openapi/operation'
import { role } from '@/interface/routes/session/session.schemas'
import { courseSchema, occurrenceWithUnitSchema } from '@/interface/routes/catalog.schemas'
import {
  toAdminUserListItemResponse,
  toAdminUserResponse,
  toUserAdminChangeResponse,
} from '@/interface/routes/admin/admin-users.presenter'

type AdminUsersDependencies = {
  decorator: {
    repositories: {
      adminUserRepository: AdminUserRepository
      adminRepository: AdminRepository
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

const adminUserListItemSchema = t.Object({
  id: t.String(),
  name: t.String(),
  email: t.Union([t.String(), t.Null()]),
  role,
  createdAt: t.String({ format: 'date-time' }),
  scopeCounts: t.Object({
    courses: t.Integer(),
    occurrences: t.Integer(),
  }),
})

const adminUserPageSchema = t.Object({
  users: t.Array(adminUserListItemSchema),
  page: t.Integer(),
  pageSize: t.Integer(),
  total: t.Integer(),
  totalPages: t.Integer(),
})

const adminChangesBaseProperties = {
  id: t.String(),
  changedBy: t.Object({ id: t.String(), name: t.String() }),
  createdAt: t.String({ format: 'date-time' }),
}

const scopeActionSchema = t.Union([t.Literal('GRANT'), t.Literal('REVOKE')])

const userAdminChangeSchema = t.Union([
  t.Object({
    ...adminChangesBaseProperties,
    kind: t.Literal('ROLE'),
    fromRole: role,
    toRole: role,
  }),
  t.Object({
    ...adminChangesBaseProperties,
    kind: t.Literal('COURSE_SCOPE'),
    action: scopeActionSchema,
    courseId: t.Integer(),
  }),
  t.Object({
    ...adminChangesBaseProperties,
    kind: t.Literal('OCCURRENCE_SCOPE'),
    action: scopeActionSchema,
    occurrenceId: t.Integer(),
    occurrenceYear: t.Integer(),
  }),
])

const userAdminChangePageSchema = t.Object({
  changes: t.Array(userAdminChangeSchema),
  page: t.Integer(),
  pageSize: t.Integer(),
  total: t.Integer(),
  totalPages: t.Integer(),
})

const userScopesSchema = t.Object({
  courses: t.Array(courseSchema),
  occurrences: t.Array(occurrenceWithUnitSchema),
})

const adminUsersQuerySchema = t.Object({
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  page_size: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 20 })),
  search: t.Optional(t.String()),
  roles: t.Optional(t.String({ pattern: '^(USER|ADMIN|SUPERUSER)(,(USER|ADMIN|SUPERUSER))*$' })),
})

const parseRoles = (roles: string | undefined) =>
  roles?.split(',').filter((value): value is UserRole => value === 'USER' || value === 'ADMIN' || value === 'SUPERUSER')

const userChangesQuerySchema = t.Object({
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  page_size: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 20 })),
})

const adminUserParamsSchema = t.Object({
  id: t.String({ minLength: 1 }),
})

const courseScopeParamsSchema = t.Object({
  id: t.String({ minLength: 1 }),
  courseId: t.Integer(),
})

const occurrenceScopeParamsSchema = t.Object({
  id: t.String({ minLength: 1 }),
  occurrenceId: t.Integer(),
  occurrenceYear: t.Integer(),
})

const changeUserRoleBodySchema = t.Object({
  role,
})

function throwIfScopeFailed(
  result: UserScopeMutationOutcome,
  ids: { userId: string; courseId?: number; occurrenceId?: number; occurrenceYear?: number },
): void {
  switch (result.kind) {
    case 'ok':
      return
    case 'actor-not-superuser':
      throw httpError.forbidden()
    case 'user-not-found':
      throw new HttpError('user-not-found', `User ${ids.userId} not found`, 404)
    case 'user-not-admin':
      throw new HttpError('user-not-admin', `User ${ids.userId} is not an admin`, 409)
    case 'course-not-found':
      throw new HttpError('course-not-found', `Course ${ids.courseId} not found`, 404)
    case 'occurrence-not-found':
      throw new HttpError('occurrence-not-found', `Occurrence ${ids.occurrenceId}/${ids.occurrenceYear} not found`, 404)
  }
}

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
          roles: parseRoles(query.roles),
        })
        return {
          ...page,
          users: page.users.map(toAdminUserListItemResponse),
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
        detail: apiDetail({ tag: 'admin-users', summary: 'List users', operationId: 'adminListUsers' }),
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
        detail: apiDetail({ tag: 'admin-users', summary: 'Change a user role', operationId: 'adminChangeUserRole' }),
      },
    )
    .get(
      '/:id/changes',
      async ({ repositories, user, params, query }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const listChanges = createListUserChanges({ users: repositories.adminUserRepository })
        const page = await listChanges(params.id, {
          page: query.page ?? 1,
          pageSize: query.page_size ?? 20,
        })
        if (page === null) throw new HttpError('user-not-found', `User ${params.id} not found`, 404)

        return {
          ...page,
          changes: page.changes.map(toUserAdminChangeResponse),
        }
      },
      {
        params: adminUserParamsSchema,
        query: userChangesQuerySchema,
        response: {
          200: userAdminChangePageSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-users',
          summary: 'List a user admin changes',
          operationId: 'adminListUserChanges',
        }),
      },
    )
    .get(
      '/:id/scopes',
      async ({ repositories, user, params }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const getUserScopes = createGetUserScopes({
          users: repositories.adminUserRepository,
          admins: repositories.adminRepository,
        })
        const scopes = await getUserScopes(params.id)
        if (scopes === null) throw new HttpError('user-not-found', `User ${params.id} not found`, 404)

        return scopes
      },
      {
        params: adminUserParamsSchema,
        response: {
          200: userScopesSchema,
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-users',
          summary: 'List a user course and occurrence scopes',
          operationId: 'adminGetUserScopes',
        }),
      },
    )
    .put(
      '/:id/courses/:courseId',
      async ({ repositories, user, params }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const grantCourseScope = createGrantCourseScope({ users: repositories.adminUserRepository })
        const result = await grantCourseScope({
          actorId: user.id,
          targetUserId: params.id,
          courseId: params.courseId,
        })
        throwIfScopeFailed(result, { userId: params.id, courseId: params.courseId })
        return status(204)
      },
      {
        params: courseScopeParamsSchema,
        response: {
          204: t.Void(),
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-users',
          summary: 'Grant a user admin scope over a course',
          operationId: 'adminGrantCourseScope',
        }),
      },
    )
    .delete(
      '/:id/courses/:courseId',
      async ({ repositories, user, params }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const revokeCourseScope = createRevokeCourseScope({ users: repositories.adminUserRepository })
        const result = await revokeCourseScope({
          actorId: user.id,
          targetUserId: params.id,
          courseId: params.courseId,
        })
        throwIfScopeFailed(result, { userId: params.id, courseId: params.courseId })
        return status(204)
      },
      {
        params: courseScopeParamsSchema,
        response: {
          204: t.Void(),
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-users',
          summary: 'Revoke a user admin scope over a course',
          operationId: 'adminRevokeCourseScope',
        }),
      },
    )
    .put(
      '/:id/occurrences/:occurrenceId/:occurrenceYear',
      async ({ repositories, user, params }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const grantOccurrenceScope = createGrantOccurrenceScope({ users: repositories.adminUserRepository })
        const result = await grantOccurrenceScope({
          actorId: user.id,
          targetUserId: params.id,
          occurrenceId: params.occurrenceId,
          occurrenceYear: params.occurrenceYear,
        })
        throwIfScopeFailed(result, {
          userId: params.id,
          occurrenceId: params.occurrenceId,
          occurrenceYear: params.occurrenceYear,
        })
        return status(204)
      },
      {
        params: occurrenceScopeParamsSchema,
        response: {
          204: t.Void(),
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-users',
          summary: 'Grant a user admin scope over an occurrence',
          operationId: 'adminGrantOccurrenceScope',
        }),
      },
    )
    .delete(
      '/:id/occurrences/:occurrenceId/:occurrenceYear',
      async ({ repositories, user, params }) => {
        if (!user) throw httpError.unauthorized()
        if (!isSuperuser(user)) throw httpError.forbidden()

        const revokeOccurrenceScope = createRevokeOccurrenceScope({ users: repositories.adminUserRepository })
        const result = await revokeOccurrenceScope({
          actorId: user.id,
          targetUserId: params.id,
          occurrenceId: params.occurrenceId,
          occurrenceYear: params.occurrenceYear,
        })
        throwIfScopeFailed(result, {
          userId: params.id,
          occurrenceId: params.occurrenceId,
          occurrenceYear: params.occurrenceYear,
        })
        return status(204)
      },
      {
        params: occurrenceScopeParamsSchema,
        response: {
          204: t.Void(),
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-users',
          summary: 'Revoke a user admin scope over an occurrence',
          operationId: 'adminRevokeOccurrenceScope',
        }),
      },
    )
