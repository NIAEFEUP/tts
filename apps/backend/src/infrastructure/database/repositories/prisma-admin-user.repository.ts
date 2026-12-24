import { and, or } from '@prisma/orm-postgres/orm-client'

import type { UserRole } from '@/core/auth/user'
import type {
  AdminUser,
  AdminUserFilters,
  AdminUserPage,
  AdminUserRepository,
  ChangeUserRoleInput,
  ChangeUserRoleOutcome,
  CourseScopeInput,
  GlobalUserAdminChange,
  GlobalUserAdminChangeFilters,
  GlobalUserAdminChangePage,
  OccurrenceScopeInput,
  UserAdminChange,
  UserAdminChangeAction,
  UserAdminChangePage,
  UserScopeMutationOutcome,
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

type ChangeRow = {
  id: string
  kind: 'ROLE' | 'COURSE_SCOPE' | 'OCCURRENCE_SCOPE'
  action: UserAdminChangeAction | null
  fromRole: UserRole | null
  toRole: UserRole | null
  courseId: number | null
  occurrenceId: number | null
  occurrenceYear: number | null
  createdAt: InstantLike
  changedBy: { id: string; name: string } | null
}

type GlobalChangeRow = ChangeRow & { user: { id: string; name: string } | null }

type CourseLabelRow = { id: number; acronym: string; name: string }

type OccurrenceLabelRow = { id: number; year: number; acronym: string; name: string }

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

function mapChange(row: ChangeRow): UserAdminChange {
  if (!row.changedBy) throw new Error(`UserAdminChange ${row.id} has no actor row`)
  const base = {
    id: row.id,
    changedBy: { id: row.changedBy.id, name: row.changedBy.name },
    createdAt: toDate(row.createdAt),
  }

  switch (row.kind) {
    case 'ROLE':
      if (row.fromRole === null || row.toRole === null) {
        throw new Error(`Role change ${row.id} is missing fromRole/toRole`)
      }
      return { ...base, kind: 'ROLE', fromRole: row.fromRole, toRole: row.toRole }
    case 'COURSE_SCOPE':
      if (row.action === null || row.courseId === null) {
        throw new Error(`Course scope change ${row.id} is missing action/courseId`)
      }
      return { ...base, kind: 'COURSE_SCOPE', action: row.action, courseId: row.courseId }
    case 'OCCURRENCE_SCOPE':
      if (row.action === null || row.occurrenceId === null || row.occurrenceYear === null) {
        throw new Error(`Occurrence scope change ${row.id} is missing action/occurrenceId/occurrenceYear`)
      }
      return {
        ...base,
        kind: 'OCCURRENCE_SCOPE',
        action: row.action,
        occurrenceId: row.occurrenceId,
        occurrenceYear: row.occurrenceYear,
      }
  }
}

function mapGlobalChange(
  row: GlobalChangeRow,
  courseLabel: CourseLabelRow | null,
  occurrenceLabel: OccurrenceLabelRow | null,
): GlobalUserAdminChange {
  if (!row.user) throw new Error(`UserAdminChange ${row.id} has no target user row`)
  const change = mapChange(row)
  const user = { id: row.user.id, name: row.user.name }
  if (change.kind === 'COURSE_SCOPE') {
    const course = courseLabel ? { id: courseLabel.id, acronym: courseLabel.acronym, name: courseLabel.name } : null
    return { ...change, user, course }
  }
  if (change.kind === 'OCCURRENCE_SCOPE') {
    const occurrence = occurrenceLabel
      ? {
          id: occurrenceLabel.id,
          year: occurrenceLabel.year,
          acronym: occurrenceLabel.acronym,
          name: occurrenceLabel.name,
        }
      : null
    return { ...change, user, occurrence }
  }
  return { ...change, user }
}

/** `%`, `_` and `\` are LIKE metacharacters; search matches them literally. */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, '\\$&')}%`
}

function usersForSearch(client: OrmClient, search: string | undefined, roles?: UserRole[]) {
  const term = search?.trim()
  const roleFilter = roles && roles.length > 0 ? roles : null

  if (!term) {
    if (!roleFilter) return client.orm.public.User
    return client.orm.public.User.where((user) => user.role.in(roleFilter))
  }

  const pattern = likePattern(term)
  return client.orm.public.User.where((user) => {
    const matchesSearch = or(user.id.ilike(pattern), user.name.ilike(pattern), user.email.ilike(pattern))
    return roleFilter ? and(matchesSearch, user.role.in(roleFilter)) : matchesSearch
  })
}

function adminChangesForFilters(client: OrmClient, filters: GlobalUserAdminChangeFilters) {
  let query = client.orm.public.UserAdminChange

  if (filters.userId !== undefined) query = query.where({ userId: filters.userId })
  if (filters.changedById !== undefined) query = query.where({ changedById: filters.changedById })
  if (filters.kind && filters.kind.length > 0) {
    const kinds = filters.kind
    query = query.where((change) => change.kind.in(kinds))
  }
  if (filters.action !== undefined) query = query.where({ action: filters.action })

  return query
}

type ScopeChangeInput =
  | ({ kind: 'COURSE' } & CourseScopeInput & { grant: boolean })
  | ({ kind: 'OCCURRENCE' } & OccurrenceScopeInput & { grant: boolean })

export function createPrismaAdminUserRepository({ db }: { db: Db }): AdminUserRepository {
  const databaseClock = () =>
    db.raw.sql`SELECT clock_timestamp() AS "now"`.returnsRow({ now: 'pg/timestamptz-temporal@1' }).build()

  async function applyScopeChange(input: ScopeChangeInput): Promise<UserScopeMutationOutcome> {
    return db.transaction(async (tx): Promise<UserScopeMutationOutcome> => {
      // Serialize with role changes and enrollment decisions by locking every
      // involved user row in ascending id order. The set includes all current
      // superusers so a grant/revoke cannot commit after its actor was
      // demoted, and the actor/target so the same global order holds across
      // paths (and prevents deadlocks).
      await tx.orm.public.User.where((user) =>
        or(user.role.eq('SUPERUSER'), user.id.in([input.actorId, input.targetUserId])),
      )
        .orderBy((user) => user.id.asc())
        .forNoKeyUpdate()
        .select('id')
        .all()

      const actor = await tx.orm.public.User.where({ id: input.actorId }).select('role').first()
      if (!actor || actor.role !== 'SUPERUSER') return { kind: 'actor-not-superuser' }

      const target = await tx.orm.public.User.where({ id: input.targetUserId })
        .forNoKeyUpdate()
        .select('id', 'role')
        .first()
      if (!target) return { kind: 'user-not-found' }
      if (input.grant && target.role === 'USER') return { kind: 'user-not-admin' }

      if (input.kind === 'COURSE') {
        if (input.grant) {
          const course = await tx.orm.public.Course.where({ id: input.courseId }).select('id').first()
          if (!course) return { kind: 'course-not-found' }

          const existing = await tx.orm.public.AdminCourse.where({
            userId: input.targetUserId,
            courseId: input.courseId,
          })
            .select('courseId')
            .first()
          if (existing) return { kind: 'ok' }

          await tx.orm.public.AdminCourse.create({ userId: input.targetUserId, courseId: input.courseId })
        } else {
          const deleted = await tx.orm.public.AdminCourse.where({
            userId: input.targetUserId,
            courseId: input.courseId,
          }).deleteAndCount()
          if (deleted === 0) return { kind: 'ok' }
        }

        const [clock] = await tx.query(databaseClock())
        if (!clock) throw new Error('Could not read the database clock')
        await tx.orm.public.UserAdminChange.create({
          userId: input.targetUserId,
          changedById: input.actorId,
          kind: 'COURSE_SCOPE',
          action: input.grant ? 'GRANT' : 'REVOKE',
          courseId: input.courseId,
          createdAt: clock.now,
        })
        return { kind: 'ok' }
      }

      if (input.grant) {
        const occurrence = await tx.orm.public.Occurrence.where({
          id: input.occurrenceId,
          year: input.occurrenceYear,
        })
          .select('id')
          .first()
        if (!occurrence) return { kind: 'occurrence-not-found' }

        const existing = await tx.orm.public.AdminOccurrence.where({
          userId: input.targetUserId,
          occurrenceId: input.occurrenceId,
          occurrenceYear: input.occurrenceYear,
        })
          .select('occurrenceId')
          .first()
        if (existing) return { kind: 'ok' }

        await tx.orm.public.AdminOccurrence.create({
          userId: input.targetUserId,
          occurrenceId: input.occurrenceId,
          occurrenceYear: input.occurrenceYear,
        })
      } else {
        const deleted = await tx.orm.public.AdminOccurrence.where({
          userId: input.targetUserId,
          occurrenceId: input.occurrenceId,
          occurrenceYear: input.occurrenceYear,
        }).deleteAndCount()
        if (deleted === 0) return { kind: 'ok' }
      }

      const [clock] = await tx.query(databaseClock())
      if (!clock) throw new Error('Could not read the database clock')
      await tx.orm.public.UserAdminChange.create({
        userId: input.targetUserId,
        changedById: input.actorId,
        kind: 'OCCURRENCE_SCOPE',
        action: input.grant ? 'GRANT' : 'REVOKE',
        occurrenceId: input.occurrenceId,
        occurrenceYear: input.occurrenceYear,
        createdAt: clock.now,
      })
      return { kind: 'ok' }
    })
  }

  return {
    async list(filters: AdminUserFilters): Promise<AdminUserPage> {
      const { total } = await usersForSearch(db, filters.search, filters.roles).aggregate((aggregate) => ({
        total: aggregate.count(),
      }))

      const rows = await usersForSearch(db, filters.search, filters.roles)
        .select(...USER_COLUMNS)
        .orderBy([(user) => user.name.asc(), (user) => user.id.asc()])
        .limit(filters.pageSize)
        .offset((filters.page - 1) * filters.pageSize)
        .all()

      const userIds = rows.map((row) => row.id)
      const scopeCounts = new Map<string, { courses: number; occurrences: number }>(
        userIds.map((id) => [id, { courses: 0, occurrences: 0 }]),
      )

      if (userIds.length > 0) {
        const [courseLinks, occurrenceLinks] = await Promise.all([
          db.orm.public.AdminCourse.where((scope) => scope.userId.in(userIds))
            .select('userId')
            .all(),
          db.orm.public.AdminOccurrence.where((scope) => scope.userId.in(userIds))
            .select('userId')
            .all(),
        ])
        for (const link of courseLinks) {
          const counts = scopeCounts.get(link.userId)
          if (counts) counts.courses += 1
        }
        for (const link of occurrenceLinks) {
          const counts = scopeCounts.get(link.userId)
          if (counts) counts.occurrences += 1
        }
      }

      return {
        users: rows.map((row) => ({
          ...mapUser(row),
          scopeCounts: scopeCounts.get(row.id) ?? { courses: 0, occurrences: 0 },
        })),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },

    async exists(id) {
      const user = await db.orm.public.User.where({ id }).select('id').first()
      return user !== null
    },

    async changeRole(input: ChangeUserRoleInput): Promise<ChangeUserRoleOutcome> {
      const { actorId, targetUserId, role } = input

      return db.transaction(async (tx) => {
        // Serialize every role change on the current superuser rows plus the
        // actor and target, all locked in ascending id order so paths that
        // lock multiple users (role changes, scope changes, enrollment
        // decisions) cannot deadlock. Two concurrent demotions of different
        // superusers then run one after the other, and the second re-reads the
        // remaining superuser count. FOR NO KEY UPDATE still conflicts with
        // another role change's lock, but not with the FOR KEY SHARE taken by
        // FK checks on these users.
        const lockedSuperusers = await tx.orm.public.User.where((user) =>
          or(user.role.eq('SUPERUSER'), user.id.in([actorId, targetUserId])),
        )
          .orderBy((user) => user.id.asc())
          .forNoKeyUpdate()
          .select('id', 'role')
          .all()
        const superuserCount = lockedSuperusers.filter((user) => user.role === 'SUPERUSER').length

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
          superuserCount,
        })
        if (decision.kind === 'rejected') return { kind: decision.reason }

        await tx.orm.public.User.where({ id: targetUserId }).update({ role })

        // `createdAt` defaults to `now()`, which is the transaction start: a
        // request that waited on the locks above would otherwise be stamped
        // earlier than a change that committed while it waited. Read the clock
        // after acquiring the locks so history follows the actual change order.
        const [clock] = await tx.query(databaseClock())
        if (!clock) throw new Error('Could not read the database clock')

        await tx.orm.public.UserAdminChange.create({
          userId: targetUserId,
          changedById: actorId,
          kind: 'ROLE',
          fromRole: target.role,
          toRole: role,
          createdAt: clock.now,
        })

        return { kind: 'ok', user: mapUser({ ...target, role }) }
      })
    },

    async listChanges(userId, filters): Promise<UserAdminChangePage | null> {
      const user = await db.orm.public.User.where({ id: userId }).select('id').first()
      if (!user) return null

      const { total } = await db.orm.public.UserAdminChange.where({ userId }).aggregate((aggregate) => ({
        total: aggregate.count(),
      }))

      const rows = await db.orm.public.UserAdminChange.where({ userId })
        .include('changedBy', (changedBy) => changedBy.select('id', 'name'))
        .orderBy([(change) => change.createdAt.desc(), (change) => change.id.desc()])
        .limit(filters.pageSize)
        .offset((filters.page - 1) * filters.pageSize)
        .all()

      return {
        changes: rows.map((row) =>
          mapChange({
            ...row,
            kind: row.kind,
            action: row.action,
            fromRole: row.fromRole,
            toRole: row.toRole,
            courseId: row.courseId,
            occurrenceId: row.occurrenceId,
            occurrenceYear: row.occurrenceYear,
            createdAt: row.createdAt,
            changedBy: row.changedBy,
          }),
        ),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },

    async listAllChanges(filters): Promise<GlobalUserAdminChangePage> {
      const { total } = await adminChangesForFilters(db, filters).aggregate((aggregate) => ({
        total: aggregate.count(),
      }))

      const rows = await adminChangesForFilters(db, filters)
        .include('user', (user) => user.select('id', 'name'))
        .include('changedBy', (changedBy) => changedBy.select('id', 'name'))
        .orderBy([(change) => change.createdAt.desc(), (change) => change.id.desc()])
        .limit(filters.pageSize)
        .offset((filters.page - 1) * filters.pageSize)
        .all()

      const courseIds = [
        ...new Set(rows.flatMap((row) => (row.kind === 'COURSE_SCOPE' && row.courseId !== null ? [row.courseId] : []))),
      ]
      const courses =
        courseIds.length > 0
          ? await db.orm.public.Course.where((course) => course.id.in(courseIds))
              .select('id', 'acronym', 'name')
              .all()
          : []
      const coursesById = new Map(courses.map((course) => [course.id, course] as const))

      const occurrencePairs = new Map<string, { id: number; year: number }>()
      for (const row of rows) {
        if (row.kind === 'OCCURRENCE_SCOPE' && row.occurrenceId !== null && row.occurrenceYear !== null) {
          occurrencePairs.set(`${row.occurrenceId}:${row.occurrenceYear}`, {
            id: row.occurrenceId,
            year: row.occurrenceYear,
          })
        }
      }
      const occurrences =
        occurrencePairs.size > 0
          ? await db.orm.public.Occurrence.where((occurrence) =>
              or(
                ...[...occurrencePairs.values()].map((pair) =>
                  and(occurrence.id.eq(pair.id), occurrence.year.eq(pair.year)),
                ),
              ),
            )
              .include('courseUnit', (unit) => unit.select('acronym', 'name'))
              .all()
          : []
      const occurrencesByKey = new Map<string, OccurrenceLabelRow>()
      for (const occurrence of occurrences) {
        if (!occurrence.courseUnit) {
          throw new Error(`Occurrence (${occurrence.id}, ${occurrence.year}) has no course unit`)
        }
        occurrencesByKey.set(`${occurrence.id}:${occurrence.year}`, {
          id: occurrence.id,
          year: occurrence.year,
          acronym: occurrence.courseUnit.acronym,
          name: occurrence.courseUnit.name,
        })
      }

      return {
        changes: rows.map((row) =>
          mapGlobalChange(
            {
              ...row,
              kind: row.kind,
              action: row.action,
              fromRole: row.fromRole,
              toRole: row.toRole,
              courseId: row.courseId,
              occurrenceId: row.occurrenceId,
              occurrenceYear: row.occurrenceYear,
              createdAt: row.createdAt,
              user: row.user,
              changedBy: row.changedBy,
            },
            row.kind === 'COURSE_SCOPE' && row.courseId !== null ? (coursesById.get(row.courseId) ?? null) : null,
            row.kind === 'OCCURRENCE_SCOPE' && row.occurrenceId !== null && row.occurrenceYear !== null
              ? (occurrencesByKey.get(`${row.occurrenceId}:${row.occurrenceYear}`) ?? null)
              : null,
          ),
        ),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },

    grantCourseScope: (input) => applyScopeChange({ ...input, kind: 'COURSE', grant: true }),
    revokeCourseScope: (input) => applyScopeChange({ ...input, kind: 'COURSE', grant: false }),
    grantOccurrenceScope: (input) => applyScopeChange({ ...input, kind: 'OCCURRENCE', grant: true }),
    revokeOccurrenceScope: (input) => applyScopeChange({ ...input, kind: 'OCCURRENCE', grant: false }),
  }
}
