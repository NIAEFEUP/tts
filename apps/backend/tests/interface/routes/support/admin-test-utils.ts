import type { AuthUser, UserRole } from '@/core/auth/user'
import type { AdminRepository } from '@/domain/ports/admin.repository'
import type {
  AdminUser,
  AdminUserRepository,
  GlobalUserAdminChange,
  UserAdminChange,
  UserAdminChangeAction,
  UserAdminChangePage,
} from '@/domain/ports/admin-user.repository'
import type {
  AdminEnrollmentRequest,
  AdminEnrollmentRequestRepository,
} from '@/domain/ports/admin-enrollment-request.repository'
import type { EnrollmentRequest, EnrollmentRequestAdminState } from '@/domain/ports/enrollment-request.repository'
import { evaluateUserRoleChange } from '@/domain/services/user-role-change'
import { createApp } from '@/main'

import { ADMIN, TEST_USER, createFakeSessions } from './auth-test-utils'
import { COURSES, COURSE_UNITS, OCCURRENCES, createFakeAdminRepository } from './catalog-test-utils'
import type { AdminScopeFixtures, OccurrenceKey } from './catalog-test-utils'
import { createRequester } from './http-test-utils'
import { createGet } from './user-test-utils'

export { createFakeAdminRepository } from './catalog-test-utils'
export type { AdminScopeFixtures, OccurrenceKey } from './catalog-test-utils'

// Harness for the `/v1/admin/*` route tests. Same idea as `createUsersApp`:
// the real app through `app.handle(request)`, fake repositories, no database.
//
// The fake `AdminRepository` follows the same rules as the Prisma one: scope
// comes only from the two scope tables, an occurrence is the `(id, year)` pair,
// and the results are ordered the same way. So the tests check real behaviour,
// not just that a fixture is passed through.

// Same rule as the Prisma repository: only these admin states can still be decided.
const DECIDABLE_ADMIN_STATES: EnrollmentRequestAdminState[] = ['UNTREATED', 'AWAITING_INFORMATION']

const isDecidable = (request: EnrollmentRequest) =>
  request.status === 'PENDING' && DECIDABLE_ADMIN_STATES.includes(request.adminState)

/** The student name the fake admin repository attaches to every request. */
export const fakeUserName = (userId: string) => `Student ${userId}`

const withUserName = (request: EnrollmentRequest): AdminEnrollmentRequest => ({
  ...structuredClone(request),
  userName: fakeUserName(request.userId),
})

/** One row of the `Enrollment` table: a student in a class. */
export type FakeEnrollment = { userId: string; classId: string }

/** The two classes the fake gives every occurrence that has classes; `T1` sorts first. */
export const fakeClassIds = (occurrenceId: number, occurrenceYear: number) => [
  `${occurrenceId}-${occurrenceYear}-T1`,
  `${occurrenceId}-${occurrenceYear}-T2`,
]

export type FakeAdminEnrollmentRequestOptions = {
  /** `AdminOccurrence` rows: admin user id → `(id, year)` pairs. No entry means no scope. */
  occurrenceScopes?: Record<string, OccurrenceKey[]>
  /** User roles by id. A missing role is treated as `USER`, who cannot decide requests. */
  roles?: Record<string, UserRole>
  /** Occurrences that have no classes: accepting an enroll option on them cannot be applied. */
  occurrencesWithoutClasses?: OccurrenceKey[]
  /** The `Enrollment` table. Mutated in place by accept, so tests can assert on it. */
  enrollments?: FakeEnrollment[]
}

type RequestOption = EnrollmentRequest['options'][number]

/**
 * Fake of the admin request repository, with the same rules as the Prisma one:
 * the admin sees only requests with at least one option in their occurrence
 * scope, a decision needs every option in scope, accept enrolls the student in
 * one class per occurrence (the lowest id) and drop removes the enrollments of
 * that occurrence. Pass a `Map` to share the store with the student repository,
 * so a withdrawal is visible to the admin list.
 */
export function createFakeAdminEnrollmentRequestRepository(
  source: EnrollmentRequest[] | Map<string, EnrollmentRequest> = [],
  {
    occurrenceScopes = {},
    roles = {},
    occurrencesWithoutClasses = [],
    enrollments = [],
  }: FakeAdminEnrollmentRequestOptions = {},
): AdminEnrollmentRequestRepository {
  const store = Array.isArray(source)
    ? new Map(source.map((request) => [request.id, structuredClone(request)]))
    : source

  // Match on the pair (id, year): the id alone repeats across years.
  const inScope = (scope: OccurrenceKey[], option: RequestOption) =>
    scope.some((key) => key.id === option.occurrence.id && key.year === option.occurrence.year)

  const classesOf = (option: RequestOption) =>
    occurrencesWithoutClasses.some((key) => key.id === option.occurrence.id && key.year === option.occurrence.year)
      ? []
      : fakeClassIds(option.occurrence.id, option.occurrence.year)

  // Checks shared by accept and reject, in the order the Prisma repository runs them.
  const check = (adminUserId: string, id: string) => {
    const request = store.get(id)
    if (!request) return { kind: 'not-found' as const }

    // Same rule as the Prisma repository: a demoted USER keeps their scope rows
    // but can no longer decide requests.
    if ((roles[adminUserId] ?? 'USER') === 'USER') return { kind: 'forbidden' as const }

    // Scope first, so an admin outside the scope cannot learn the state of the request.
    const scope = occurrenceScopes[adminUserId] ?? []
    if (request.options.length === 0 || request.options.some((option) => !inScope(scope, option)))
      return { kind: 'forbidden' as const }

    if (!isDecidable(request)) return { kind: 'not-pending' as const }

    return { kind: 'checked' as const, request }
  }

  return {
    async findForAdmin(adminUserId, filters) {
      const scope = occurrenceScopes[adminUserId] ?? []

      const all = [...store.values()]
        // Withdrawn requests are not for the admin to decide, so they are not listed.
        .filter((request) => request.status !== 'CANCELLED')
        // Only the options in scope count, also for the course and year filters.
        .map((request) => ({ request, scoped: request.options.filter((option) => inScope(scope, option)) }))
        .filter(({ scoped }) => scoped.length > 0)
        .filter(({ request }) => !filters.activeStates?.length || filters.activeStates.includes(request.adminState))
        .filter(({ scoped }) => {
          if (filters.activeCourse === undefined && filters.activeCurricularYear === undefined) return true
          // One option has to match the course and the year together.
          return scoped.some((option) => {
            if (filters.activeCourse !== undefined) {
              const occurrence = OCCURRENCES.find(
                (row) => row.id === option.occurrence.id && row.year === option.occurrence.year,
              )
              if (occurrence?.courseId !== filters.activeCourse) return false
            }
            if (filters.activeCurricularYear !== undefined) {
              const unit = COURSE_UNITS.find((row) => row.id === option.occurrence.courseUnit.id)
              if (unit?.courseUnitYear !== filters.activeCurricularYear) return false
            }
            return true
          })
        })
        // The admin only gets the options inside the scope.
        .map(({ request, scoped }) => ({ ...request, options: scoped }))
        // Newest first; the id breaks ties.
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      const offset = (filters.page - 1) * filters.pageSize
      return {
        requests: all.slice(offset, offset + filters.pageSize).map(withUserName),
        page: filters.page,
        pageSize: filters.pageSize,
        total: all.length,
        totalPages: all.length === 0 ? 0 : Math.ceil(all.length / filters.pageSize),
      }
    },

    async resolveAcceptanceTarget(adminUserId, id) {
      const checked = check(adminUserId, id)
      if (checked.kind !== 'checked') return checked
      return { kind: 'ok' as const, userId: checked.request.userId }
    },

    async acceptForAdmin(adminUserId, id) {
      const checked = check(adminUserId, id)
      if (checked.kind !== 'checked') return checked
      const { request } = checked

      const plans = request.options.map((option) => ({ option, classes: classesOf(option) }))
      // Pending but not applicable: nothing changes.
      if (plans.some(({ option, classes }) => option.enrolling && classes.length === 0))
        return { kind: 'occurrence-has-no-classes' as const }

      request.status = 'ACCEPTED'
      request.adminState = 'TREATED'
      request.updatedAt = new Date()

      for (const { option, classes } of plans) {
        if (classes.length === 0) continue

        const inOccurrence = (enrollment: FakeEnrollment) =>
          enrollment.userId === request.userId && classes.includes(enrollment.classId)

        if (option.enrolling) {
          // One class per occurrence; nothing to add if the student is already in one.
          const [target] = [...classes].sort()
          if (target && !enrollments.some(inOccurrence)) enrollments.push({ userId: request.userId, classId: target })
        } else {
          for (let index = enrollments.length - 1; index >= 0; index--) {
            if (inOccurrence(enrollments[index]!)) enrollments.splice(index, 1)
          }
        }
      }

      return { kind: 'ok' as const, request: withUserName(request) }
    },

    async rejectForAdmin(adminUserId, id) {
      const checked = check(adminUserId, id)
      if (checked.kind !== 'checked') return checked
      const { request } = checked

      request.adminState = 'REJECTED'
      request.updatedAt = new Date()
      return { kind: 'ok' as const, request: withUserName(request) }
    },
  }
}

/** `ADMIN` by default; pass `'USER'` or `'SUPERUSER'` for the other tiers. */
export function userWithRole(role: UserRole): AuthUser {
  return { ...ADMIN, role }
}

// A repository that fails if it is reached: auth/role guards must stop first.
export const unreachableAdminUserRepository: AdminUserRepository = {
  async list() {
    throw new Error('the repository must not be called')
  },
  async exists() {
    throw new Error('the repository must not be called')
  },
  async changeRole() {
    throw new Error('the repository must not be called')
  },
  async listChanges() {
    throw new Error('the repository must not be called')
  },
  async listAllChanges() {
    throw new Error('the repository must not be called')
  },
  async grantCourseScope() {
    throw new Error('the repository must not be called')
  },
  async revokeCourseScope() {
    throw new Error('the repository must not be called')
  },
  async grantOccurrenceScope() {
    throw new Error('the repository must not be called')
  },
  async revokeOccurrenceScope() {
    throw new Error('the repository must not be called')
  },
}

type AdminAppOptions = AdminScopeFixtures & {
  /** Role of the signed-in session. Defaults to `ADMIN`. */
  role?: UserRole
  /** Replace the fake repository outright. */
  adminRepository?: AdminRepository
}

/** The app with the fake admin repository and a signed-in session of `role`. */
export function createAdminApp({ role = 'ADMIN', adminRepository, ...fixtures }: AdminAppOptions = {}) {
  const app = createApp({
    repositories: {
      adminRepository: adminRepository ?? createFakeAdminRepository(fixtures),
      sessionRepository: createFakeSessions(userWithRole(role)),
    },
  })

  return { app, get: createGet(app) }
}

/** One `UserAdminChange` row in the fake store, before resolving the actor name. */
export type FakeAdminChange =
  | {
      id: string
      userId: string
      changedById: string
      kind: 'ROLE'
      fromRole: UserRole
      toRole: UserRole
      createdAt: Date
    }
  | {
      id: string
      userId: string
      changedById: string
      kind: 'COURSE_SCOPE'
      action: UserAdminChangeAction
      courseId: number
      createdAt: Date
    }
  | {
      id: string
      userId: string
      changedById: string
      kind: 'OCCURRENCE_SCOPE'
      action: UserAdminChangeAction
      occurrenceId: number
      occurrenceYear: number
      createdAt: Date
    }

export type FakeAdminUserStore = {
  users: AdminUser[]
  changes: FakeAdminChange[]
  /** Same live scope maps the default `AdminRepository` reads. */
  courseScopes: Record<string, number[]>
  occurrenceScopes: Record<string, OccurrenceKey[]>
}

/**
 * Fake of the admin-user repository with the same observable rules as the
 * Prisma one: users are ordered by name then id, search is a case-insensitive
 * substring over id, name and email, and role/scope changes update the state
 * and append an audit row. The transactional/concurrency guarantees are covered
 * against real PostgreSQL in `tests/integration/admin-user.repository.test.ts`.
 */
export function createFakeAdminUserRepository(store: FakeAdminUserStore): AdminUserRepository {
  const cloneUser = (user: AdminUser): AdminUser => ({ ...user, createdAt: new Date(user.createdAt) })
  const nextChangeId = () => `change-${store.changes.length + 1}`

  const toDomainChange = (change: FakeAdminChange): UserAdminChange => {
    const actor = store.users.find((user) => user.id === change.changedById)
    if (!actor) throw new Error(`User ${change.changedById} not found`)
    const base = {
      id: change.id,
      changedBy: { id: actor.id, name: actor.name },
      createdAt: new Date(change.createdAt),
    }
    switch (change.kind) {
      case 'ROLE':
        return { ...base, kind: 'ROLE', fromRole: change.fromRole, toRole: change.toRole }
      case 'COURSE_SCOPE':
        return { ...base, kind: 'COURSE_SCOPE', action: change.action, courseId: change.courseId }
      case 'OCCURRENCE_SCOPE':
        return {
          ...base,
          kind: 'OCCURRENCE_SCOPE',
          action: change.action,
          occurrenceId: change.occurrenceId,
          occurrenceYear: change.occurrenceYear,
        }
    }
  }

  const toGlobalChange = (change: FakeAdminChange): GlobalUserAdminChange => {
    const target = store.users.find((user) => user.id === change.userId)
    if (!target) throw new Error(`User ${change.userId} not found`)
    const base = toDomainChange(change)
    const user = { id: target.id, name: target.name }
    if (base.kind === 'COURSE_SCOPE') {
      const course = COURSES.find((item) => item.id === base.courseId)
      return {
        ...base,
        user,
        course: course ? { id: course.id, acronym: course.acronym, name: course.name } : null,
      }
    }
    if (base.kind === 'OCCURRENCE_SCOPE') {
      const occurrence = OCCURRENCES.find((item) => item.id === base.occurrenceId && item.year === base.occurrenceYear)
      const unit = occurrence ? COURSE_UNITS.find((item) => item.id === occurrence.courseUnitId) : undefined
      return {
        ...base,
        user,
        occurrence:
          occurrence && unit
            ? { id: occurrence.id, year: occurrence.year, acronym: unit.acronym, name: unit.name }
            : null,
      }
    }
    return { ...base, user }
  }

  return {
    async list({ page, pageSize, search, roles }) {
      const term = search?.trim().toLowerCase()
      const roleFilter = roles && roles.length > 0 ? new Set(roles) : null
      const matching = store.users
        .filter(
          (user) =>
            (!roleFilter || roleFilter.has(user.role)) &&
            (!term ||
              user.id.toLowerCase().includes(term) ||
              user.name.toLowerCase().includes(term) ||
              (user.email?.toLowerCase().includes(term) ?? false)),
        )
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const offset = (page - 1) * pageSize
      return {
        users: matching.slice(offset, offset + pageSize).map((user) => ({
          ...cloneUser(user),
          scopeCounts: {
            courses: store.courseScopes[user.id]?.length ?? 0,
            occurrences: store.occurrenceScopes[user.id]?.length ?? 0,
          },
        })),
        page,
        pageSize,
        total: matching.length,
        totalPages: matching.length === 0 ? 0 : Math.ceil(matching.length / pageSize),
      }
    },

    async exists(id) {
      return store.users.some((user) => user.id === id)
    },

    async changeRole({ actorId, targetUserId, role }) {
      const target = store.users.find((user) => user.id === targetUserId)
      if (!target) return { kind: 'user-not-found' }

      const actor = store.users.find((user) => user.id === actorId)
      if (!actor) throw new Error(`User ${actorId} not found`)

      const decision = evaluateUserRoleChange({
        actorId,
        actorRole: actor.role,
        targetUserId,
        fromRole: target.role,
        toRole: role,
        superuserCount: store.users.filter((user) => user.role === 'SUPERUSER').length,
      })
      if (decision.kind === 'rejected') return { kind: decision.reason }

      const fromRole = target.role
      target.role = role
      store.changes.push({
        id: nextChangeId(),
        userId: targetUserId,
        changedById: actorId,
        kind: 'ROLE',
        fromRole,
        toRole: role,
        createdAt: new Date(),
      })
      return { kind: 'ok', user: cloneUser(target) }
    },

    async listChanges(userId, { page, pageSize }): Promise<UserAdminChangePage | null> {
      if (!store.users.some((user) => user.id === userId)) return null

      const matching = store.changes
        .filter((change) => change.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      const offset = (page - 1) * pageSize

      return {
        changes: matching.slice(offset, offset + pageSize).map(toDomainChange),
        page,
        pageSize,
        total: matching.length,
        totalPages: matching.length === 0 ? 0 : Math.ceil(matching.length / pageSize),
      }
    },

    async listAllChanges({ page, pageSize, userId, changedById, kind, action }) {
      const kindFilter = kind && kind.length > 0 ? new Set(kind) : null
      const matching = store.changes
        .filter(
          (change) =>
            (userId === undefined || change.userId === userId) &&
            (changedById === undefined || change.changedById === changedById) &&
            (!kindFilter || kindFilter.has(change.kind)) &&
            (action === undefined || ('action' in change && change.action === action)),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      const offset = (page - 1) * pageSize

      return {
        changes: matching.slice(offset, offset + pageSize).map(toGlobalChange),
        page,
        pageSize,
        total: matching.length,
        totalPages: matching.length === 0 ? 0 : Math.ceil(matching.length / pageSize),
      }
    },

    async grantCourseScope({ actorId, targetUserId, courseId }) {
      const actor = store.users.find((user) => user.id === actorId)
      if (!actor || actor.role !== 'SUPERUSER') return { kind: 'actor-not-superuser' }
      const target = store.users.find((user) => user.id === targetUserId)
      if (!target) return { kind: 'user-not-found' }
      if (target.role === 'USER') return { kind: 'user-not-admin' }
      if (!COURSES.some((course) => course.id === courseId)) return { kind: 'course-not-found' }
      const scopes = (store.courseScopes[targetUserId] ??= [])
      if (scopes.includes(courseId)) return { kind: 'ok' }
      scopes.push(courseId)
      store.changes.push({
        id: nextChangeId(),
        userId: targetUserId,
        changedById: actorId,
        kind: 'COURSE_SCOPE',
        action: 'GRANT',
        courseId,
        createdAt: new Date(),
      })
      return { kind: 'ok' }
    },

    async revokeCourseScope({ actorId, targetUserId, courseId }) {
      const actor = store.users.find((user) => user.id === actorId)
      if (!actor || actor.role !== 'SUPERUSER') return { kind: 'actor-not-superuser' }
      if (!store.users.some((user) => user.id === targetUserId)) return { kind: 'user-not-found' }
      const scopes = store.courseScopes[targetUserId] ?? []
      const index = scopes.indexOf(courseId)
      if (index === -1) return { kind: 'ok' }
      scopes.splice(index, 1)
      if (scopes.length === 0) delete store.courseScopes[targetUserId]
      store.changes.push({
        id: nextChangeId(),
        userId: targetUserId,
        changedById: actorId,
        kind: 'COURSE_SCOPE',
        action: 'REVOKE',
        courseId,
        createdAt: new Date(),
      })
      return { kind: 'ok' }
    },

    async grantOccurrenceScope({ actorId, targetUserId, occurrenceId, occurrenceYear }) {
      const actor = store.users.find((user) => user.id === actorId)
      if (!actor || actor.role !== 'SUPERUSER') return { kind: 'actor-not-superuser' }
      const target = store.users.find((user) => user.id === targetUserId)
      if (!target) return { kind: 'user-not-found' }
      if (target.role === 'USER') return { kind: 'user-not-admin' }
      if (!OCCURRENCES.some((occurrence) => occurrence.id === occurrenceId && occurrence.year === occurrenceYear)) {
        return { kind: 'occurrence-not-found' }
      }
      const scopes = (store.occurrenceScopes[targetUserId] ??= [])
      if (scopes.some((scope) => scope.id === occurrenceId && scope.year === occurrenceYear)) return { kind: 'ok' }
      scopes.push({ id: occurrenceId, year: occurrenceYear })
      store.changes.push({
        id: nextChangeId(),
        userId: targetUserId,
        changedById: actorId,
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId,
        occurrenceYear,
        createdAt: new Date(),
      })
      return { kind: 'ok' }
    },

    async revokeOccurrenceScope({ actorId, targetUserId, occurrenceId, occurrenceYear }) {
      const actor = store.users.find((user) => user.id === actorId)
      if (!actor || actor.role !== 'SUPERUSER') return { kind: 'actor-not-superuser' }
      if (!store.users.some((user) => user.id === targetUserId)) return { kind: 'user-not-found' }
      const scopes = store.occurrenceScopes[targetUserId] ?? []
      const index = scopes.findIndex((scope) => scope.id === occurrenceId && scope.year === occurrenceYear)
      if (index === -1) return { kind: 'ok' }
      scopes.splice(index, 1)
      if (scopes.length === 0) delete store.occurrenceScopes[targetUserId]
      store.changes.push({
        id: nextChangeId(),
        userId: targetUserId,
        changedById: actorId,
        kind: 'OCCURRENCE_SCOPE',
        action: 'REVOKE',
        occurrenceId,
        occurrenceYear,
        createdAt: new Date(),
      })
      return { kind: 'ok' }
    },
  }
}

type AdminUsersAppOptions = {
  /** Role of the signed-in session. Defaults to `SUPERUSER`. */
  role?: UserRole
  users?: AdminUser[]
  changes?: FakeAdminChange[]
  courseScopes?: FakeAdminUserStore['courseScopes']
  occurrenceScopes?: FakeAdminUserStore['occurrenceScopes']
  adminUserRepository?: AdminUserRepository
  adminRepository?: AdminRepository
}

/** The app with a fake admin-user repository and a signed-in session of `role`. */
export function createAdminUsersApp({
  role = 'SUPERUSER',
  users = [],
  changes = [],
  courseScopes = {},
  occurrenceScopes = {},
  adminUserRepository,
  adminRepository,
}: AdminUsersAppOptions = {}) {
  const store: FakeAdminUserStore = { users, changes, courseScopes, occurrenceScopes }
  const app = createApp({
    repositories: {
      adminUserRepository: adminUserRepository ?? createFakeAdminUserRepository(store),
      // The live scope maps make defaults reflect scope mutations just like the
      // Prisma repositories do; overrides still replace the reader outright.
      adminRepository: adminRepository ?? createFakeAdminRepository({ courseScopes, occurrenceScopes }),
      sessionRepository: createFakeSessions(role === 'SUPERUSER' ? { ...ADMIN, role } : { ...TEST_USER, role }),
    },
  })

  return { app, ...createRequester(app), store }
}
