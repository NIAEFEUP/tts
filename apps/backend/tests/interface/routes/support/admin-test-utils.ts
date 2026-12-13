import type { AuthUser, UserRole } from '@/core/auth/user'
import type { AdminRepository } from '@/domain/ports/admin.repository'
import type {
  AdminEnrollmentDecisionWrite,
  AdminEnrollmentRequest,
  AdminEnrollmentRequestRepository,
} from '@/domain/ports/admin-enrollment-request.repository'
import { isDecidableAdminEnrollmentRequest } from '@/domain/ports/admin-enrollment-request.repository'
import type { EnrollmentRequest } from '@/domain/ports/enrollment-request.repository'
import { summariseEnrollmentRequest } from '@/domain/services/enrollment-request-state'
import { createApp } from '@/main'

import { ADMIN, createFakeSessions } from './auth-test-utils'
import { COURSE_UNITS, OCCURRENCES, createFakeAdminRepository } from './catalog-test-utils'
import type { AdminScopeFixtures, OccurrenceKey } from './catalog-test-utils'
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

/** The student name the fake admin repository attaches to every request. */
export const fakeUserName = (userId: string) => `Student ${userId}`

const withUserName = (request: EnrollmentRequest): AdminEnrollmentRequest => ({
  ...structuredClone(request),
  userName: fakeUserName(request.userId),
})

/** One row of the `Enrollment` table: a student in a class. */
export type FakeEnrollment = { userId: string; classId: number }

/** The two classes the fake gives every occurrence that has classes; `T1` sorts first. */
export const fakeClassIds = (occurrenceId: number, occurrenceYear: number) => {
  const base = occurrenceId * 1_000_000 + (occurrenceYear % 10_000) * 100
  return [base + 1, base + 2]
}

export type FakeAdminEnrollmentRequestOptions = {
  /** `AdminOccurrence` rows: admin user id → `(id, year)` pairs. No entry means no scope. */
  occurrenceScopes?: Record<string, OccurrenceKey[]>
  /** Occurrences that have no classes: accepting an enroll option on them cannot be applied. */
  occurrencesWithoutClasses?: OccurrenceKey[]
  /** The `Enrollment` table. Mutated in place by accept, so tests can assert on it. */
  enrollments?: FakeEnrollment[]
}

type RequestOption = EnrollmentRequest['options'][number]

/**
 * Fake of the admin request repository. It only persists what the use-case
 * decided, mirroring the Prisma repository's split: scope/state rules live in
 * the application layer, not here. Pass a `Map` to share the store with the
 * student repository, so a withdrawal is visible to the admin list.
 */
export function createFakeAdminEnrollmentRequestRepository(
  source: EnrollmentRequest[] | Map<string, EnrollmentRequest> = [],
  { occurrenceScopes = {}, occurrencesWithoutClasses = [], enrollments = [] }: FakeAdminEnrollmentRequestOptions = {},
): AdminEnrollmentRequestRepository {
  const store = Array.isArray(source)
    ? new Map(source.map((request) => [request.id, structuredClone(request)]))
    : source

  // Match on the pair (id, year): the id alone repeats across years.
  const inScope = (scope: OccurrenceKey[], option: RequestOption) =>
    scope.some((key) => key.id === option.occurrence.id && key.year === option.occurrence.year)

  const classIdsOf = (occurrenceId: number, occurrenceYear: number) =>
    occurrencesWithoutClasses.some((key) => key.id === occurrenceId && key.year === occurrenceYear)
      ? []
      : fakeClassIds(occurrenceId, occurrenceYear)

  return {
    async findForAdmin(adminUserId, filters, canDecideAnywhere = false) {
      const scope = occurrenceScopes[adminUserId] ?? []
      const inScopeOption = (option: RequestOption) => canDecideAnywhere || inScope(scope, option)

      const all = [...store.values()]
        // Withdrawn requests are not for the admin to decide, so they are not listed.
        .filter((request) => request.status !== 'CANCELLED')
        // Only the options in scope count, also for the course and year filters.
        // A SUPERUSER sees every option.
        .map((request) => ({ request, scoped: request.options.filter(inScopeOption) }))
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
        // The admin only gets the options inside the scope, and `canDecide`
        // says whether any of their options is still waiting for a decision.
        .map(({ request, scoped }) => ({
          ...withUserName(request),
          options: scoped,
          canDecide:
            isDecidableAdminEnrollmentRequest(request) &&
            request.options.some((option) => option.adminState === 'UNTREATED' && inScopeOption(option)),
        }))
        // Newest first; the id breaks ties.
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      const offset = (filters.page - 1) * filters.pageSize
      return {
        requests: all.slice(offset, offset + filters.pageSize),
        page: filters.page,
        pageSize: filters.pageSize,
        total: all.length,
        totalPages: all.length === 0 ? 0 : Math.ceil(all.length / filters.pageSize),
      }
    },

    async findByIdForAdmin(id) {
      const request = store.get(id)
      return request ? withUserName(request) : null
    },

    async findScopeForAdmin(adminUserId) {
      return (occurrenceScopes[adminUserId] ?? []).map((key) => ({
        occurrenceId: key.id,
        occurrenceYear: key.year,
      }))
    },

    async findClassIds(occurrenceId, occurrenceYear) {
      return classIdsOf(occurrenceId, occurrenceYear)
    },

    async findEnrolledClassIds(userId, classIds) {
      return enrollments
        .filter((enrollment) => enrollment.userId === userId && classIds.includes(enrollment.classId))
        .map((enrollment) => enrollment.classId)
    },

    async applyDecision(write: AdminEnrollmentDecisionWrite) {
      const request = store.get(write.requestId)
      if (!request) return { kind: 'not-found' as const }
      if (!isDecidableAdminEnrollmentRequest(request)) return { kind: 'not-pending' as const }

      let applied = 0
      for (const decision of write.options) {
        const option = request.options.find(
          (row) => row.occurrence.id === decision.occurrenceId && row.occurrence.year === decision.occurrenceYear,
        )
        // An option another admin already decided is skipped, like the
        // conditional update in the Prisma repository.
        if (!option || option.adminState !== 'UNTREATED') continue
        option.adminState = decision.decision === 'accept' ? 'TREATED' : 'REJECTED'
        applied += 1

        for (const classId of decision.removeClassIds) {
          for (let index = enrollments.length - 1; index >= 0; index--) {
            const enrollment = enrollments[index]!
            if (enrollment.userId === write.userId && enrollment.classId === classId) enrollments.splice(index, 1)
          }
        }

        for (const classId of decision.addClassIds) {
          const held = enrollments.some(
            (enrollment) => enrollment.userId === write.userId && enrollment.classId === classId,
          )
          if (!held) enrollments.push({ userId: write.userId, classId })
        }
      }
      if (applied === 0) return { kind: 'not-pending' as const }

      // Same aggregation as the Prisma repository: status carries the outcome,
      // adminState only says whether every option was handled.
      const state = summariseEnrollmentRequest(request.options, request.adminState)
      request.status = state.status
      request.adminState = state.adminState
      request.updatedAt = new Date()

      return { kind: 'ok' as const, request: withUserName(request) }
    },
  }
}

/** `ADMIN` by default; pass `'USER'` or `'SUPERUSER'` for the other tiers. */
export function userWithRole(role: UserRole): AuthUser {
  return { ...ADMIN, role }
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
