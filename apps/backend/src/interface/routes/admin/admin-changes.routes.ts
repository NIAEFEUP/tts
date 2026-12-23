import { Elysia, t } from 'elysia'

import { createListAllUserChanges } from '@/application/use-cases/admin/list-all-user-changes'
import { isSuperuser } from '@/core/auth/user'
import type { AdminUserRepository, UserAdminChangeKind } from '@/domain/ports/admin-user.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import { httpError } from '@/interface/errors/errors'
import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { apiError } from '@/interface/middleware/error-handler'
import { apiDetail } from '@/interface/openapi/operation'
import { role } from '@/interface/routes/session/session.schemas'
import { toGlobalUserAdminChangeResponse } from '@/interface/routes/admin/admin-changes.presenter'

type AdminChangesDependencies = {
  decorator: {
    repositories: {
      adminUserRepository: AdminUserRepository
    }
  }
  store: {}
  derive: {}
  resolve: {}
}

export type AdminChangesRoutesDeps = {
  sessions: SessionRepository
}

const scopeActionSchema = t.Union([t.Literal('GRANT'), t.Literal('REVOKE')])

const courseLabelSchema = t.Object({
  id: t.Integer(),
  acronym: t.String(),
  name: t.String(),
})

const occurrenceLabelSchema = t.Object({
  id: t.Integer(),
  year: t.Integer(),
  acronym: t.String(),
  name: t.String(),
})

const globalUserAdminChangeSchema = t.Union([
  t.Object({
    id: t.String(),
    user: t.Object({ id: t.String(), name: t.String() }),
    changedBy: t.Object({ id: t.String(), name: t.String() }),
    createdAt: t.String({ format: 'date-time' }),
    kind: t.Literal('ROLE'),
    fromRole: role,
    toRole: role,
  }),
  t.Object({
    id: t.String(),
    user: t.Object({ id: t.String(), name: t.String() }),
    changedBy: t.Object({ id: t.String(), name: t.String() }),
    createdAt: t.String({ format: 'date-time' }),
    kind: t.Literal('COURSE_SCOPE'),
    action: scopeActionSchema,
    courseId: t.Integer(),
    course: t.Union([courseLabelSchema, t.Null()]),
  }),
  t.Object({
    id: t.String(),
    user: t.Object({ id: t.String(), name: t.String() }),
    changedBy: t.Object({ id: t.String(), name: t.String() }),
    createdAt: t.String({ format: 'date-time' }),
    kind: t.Literal('OCCURRENCE_SCOPE'),
    action: scopeActionSchema,
    occurrenceId: t.Integer(),
    occurrenceYear: t.Integer(),
    occurrence: t.Union([occurrenceLabelSchema, t.Null()]),
  }),
])

const globalUserAdminChangePageSchema = t.Object({
  changes: t.Array(globalUserAdminChangeSchema),
  page: t.Integer(),
  pageSize: t.Integer(),
  total: t.Integer(),
  totalPages: t.Integer(),
})

const adminChangesQuerySchema = t.Object({
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  page_size: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 20 })),
  userId: t.Optional(t.String({ minLength: 1 })),
  changedById: t.Optional(t.String({ minLength: 1 })),
  kind: t.Optional(
    t.String({ pattern: '^(ROLE|COURSE_SCOPE|OCCURRENCE_SCOPE)(,(ROLE|COURSE_SCOPE|OCCURRENCE_SCOPE))*$' }),
  ),
  action: t.Optional(scopeActionSchema),
})

const parseKinds = (kind: string | undefined) =>
  kind
    ?.split(',')
    .filter(
      (value): value is UserAdminChangeKind =>
        value === 'ROLE' || value === 'COURSE_SCOPE' || value === 'OCCURRENCE_SCOPE',
    )

export const adminChangesRoutes = ({ sessions }: AdminChangesRoutesDeps) =>
  new Elysia<'/v1/admin/changes', AdminChangesDependencies>({ prefix: '/v1/admin/changes' })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    // Refuse signed-in non-superusers before Elysia validates the query, so
    // `USER`/`ADMIN` get the documented 403 even with invalid input. The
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

        const listChanges = createListAllUserChanges({ users: repositories.adminUserRepository })
        const page = await listChanges({
          page: query.page ?? 1,
          pageSize: query.page_size ?? 20,
          userId: query.userId,
          changedById: query.changedById,
          kind: parseKinds(query.kind),
          action: query.action,
        })
        return {
          ...page,
          changes: page.changes.map(toGlobalUserAdminChangeResponse),
        }
      },
      {
        query: adminChangesQuerySchema,
        response: {
          200: globalUserAdminChangePageSchema,
          401: 'ApiError',
          403: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'admin-changes',
          summary: 'List global admin changes',
          operationId: 'adminListChanges',
        }),
      },
    )
