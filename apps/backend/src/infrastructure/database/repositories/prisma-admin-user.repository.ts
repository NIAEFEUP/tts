import { or } from '@prisma/orm-postgres/orm-client'

import type { UserRole } from '@/core/auth/user'
import type {
  AdminUser,
  AdminUserFilters,
  AdminUserPage,
  AdminUserRepository,
  ChangeUserRoleInput,
  ChangeUserRoleOutcome,
  UserRoleChangePage,
} from '@/domain/ports/admin-user.repository'
import { evaluateUserRoleChange } from '@/domain/services/user-role-change'
import type { Db } from '@/infrastructure/database/prisma'

type OrmClient = { orm: Db['orm'] }

type InstantLike = { epochMilliseconds: number }

type UserRow = {
  id: string
  name: string
  email: string | null
  role: UserRole
  createdAt: InstantLike
}

const USER_COLUMNS = ['id', 'name', 'email', 'role', 'createdAt'] as const

const toDate = (instant: InstantLike) => new Date(instant.epochMilliseconds)

function mapUser(row: UserRow): AdminUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    createdAt: toDate(row.createdAt),
  }
}

/** `%`, `_` and `\` are LIKE metacharacters; search matches them literally. */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, '\\$&')}%`
}

function usersForSearch(client: OrmClient, search: string | undefined) {
  const term = search?.trim()
  if (!term) return client.orm.public.User

  const pattern = likePattern(term)
  return client.orm.public.User.where((user) =>
    or(user.id.ilike(pattern), user.name.ilike(pattern), user.email.ilike(pattern)),
  )
}

export function createPrismaAdminUserRepository({ db }: { db: Db }): AdminUserRepository {
  return {
    async list(filters: AdminUserFilters): Promise<AdminUserPage> {
      const { total } = await usersForSearch(db, filters.search).aggregate((aggregate) => ({
        total: aggregate.count(),
      }))

      const rows = await usersForSearch(db, filters.search)
        .select(...USER_COLUMNS)
        .orderBy([(user) => user.name.asc(), (user) => user.id.asc()])
        .limit(filters.pageSize)
        .offset((filters.page - 1) * filters.pageSize)
        .all()

      return {
        users: rows.map(mapUser),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },

    async changeRole(input: ChangeUserRoleInput): Promise<ChangeUserRoleOutcome> {
      const { actorId, targetUserId, role } = input

      return db.transaction(async (tx) => {
        // Serialize every role change on the current superuser rows, locked in
        // a deterministic order so two demotions cannot deadlock. Two
        // concurrent demotions of different superusers then run one after the
        // other, and the second re-reads the remaining superuser count.
        // FOR NO KEY UPDATE still conflicts with another role change's lock,
        // but not with the FOR KEY SHARE taken by FK checks on these users.
        const superusers = await tx.orm.public.User.where({ role: 'SUPERUSER' })
          .orderBy((user) => user.id.asc())
          .forNoKeyUpdate()
          .select('id')
          .all()

        const actor = await tx.orm.public.User.where({ id: actorId }).select('role').first()
        if (!actor) throw new Error(`User ${actorId} not found`)

        const target = await tx.orm.public.User.where({ id: targetUserId })
          .forNoKeyUpdate()
          .select(...USER_COLUMNS)
          .first()
        if (!target) return { kind: 'user-not-found' }

        const decision = evaluateUserRoleChange({
          actorId,
          actorRole: actor.role,
          targetUserId,
          fromRole: target.role,
          toRole: role,
          superuserCount: superusers.length,
        })
        if (decision.kind === 'rejected') return { kind: decision.reason }

        await tx.orm.public.User.where({ id: targetUserId }).update({ role })

        // `createdAt` defaults to `now()`, which is the transaction start: a
        // request that waited on the locks above would otherwise be stamped
        // earlier than a change that committed while it waited. Read the clock
        // after acquiring the locks so history follows the actual change order.
        const clockPlan = db.raw.sql`SELECT clock_timestamp() AS "now"`
          .returnsRow({ now: 'pg/timestamptz-temporal@1' })
          .build()
        const [clock] = await tx.query(clockPlan)
        if (!clock) throw new Error('Could not read the database clock')

        await tx.orm.public.UserRoleChange.create({
          userId: targetUserId,
          changedById: actorId,
          fromRole: target.role,
          toRole: role,
          createdAt: clock.now,
        })

        return { kind: 'ok', user: mapUser({ ...target, role }) }
      })
    },

    async listRoleChanges(userId, filters): Promise<UserRoleChangePage | null> {
      const user = await db.orm.public.User.where({ id: userId }).select('id').first()
      if (!user) return null

      const { total } = await db.orm.public.UserRoleChange.where({ userId }).aggregate((aggregate) => ({
        total: aggregate.count(),
      }))

      const rows = await db.orm.public.UserRoleChange.where({ userId })
        .include('changedBy', (changedBy) => changedBy.select('id', 'name'))
        .orderBy([(change) => change.createdAt.desc(), (change) => change.id.desc()])
        .limit(filters.pageSize)
        .offset((filters.page - 1) * filters.pageSize)
        .all()

      return {
        changes: rows.map((row) => {
          if (!row.changedBy) throw new Error(`UserRoleChange ${row.id} has no actor row`)
          return {
            id: row.id,
            changedBy: { id: row.changedBy.id, name: row.changedBy.name },
            fromRole: row.fromRole,
            toRole: row.toRole,
            createdAt: toDate(row.createdAt),
          }
        }),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },
  }
}
