import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { UserRole } from '@/core/auth/user'
import type {
  EnrollmentRequest,
  EnrollmentRequestOption,
  EnrollmentRequestRepository,
} from '@/domain/ports/enrollment-request.repository'
import type { ExchangePeriod } from '@/domain/ports/exchange-period.repository'
import { isDecidableAdminEnrollmentRequest } from '@/domain/ports/admin-enrollment-request.repository'
import { summariseEnrollmentRequest } from '@/domain/services/enrollment-request-state'
import { createApp } from '@/main'
import type { App } from '@/main'

import { createFakeAdminEnrollmentRequestRepository } from './admin-test-utils'
import type { FakeEnrollment, OccurrenceKey } from './admin-test-utils'
import { TEST_USER, createFakeSessions } from './auth-test-utils'
import { request } from './http-test-utils'
import type { ApiResponse, HttpMethod, RequestOptions } from './http-test-utils'
import {
  COURSE_UNITS,
  OCCURRENCES,
  createFakeExchangePeriodsRepository,
  createFakeOccurrenceRepository,
} from './catalog-test-utils'

export const OTHER_USER_ID = '202054321'

export function occurrenceOption(
  occurrenceId: number,
  occurrenceYear: number,
  enrolling = true,
  adminState: EnrollmentRequestOption['adminState'] = 'UNTREATED',
): EnrollmentRequestOption {
  const occurrence = OCCURRENCES.find((row) => row.id === occurrenceId && row.year === occurrenceYear)
  if (!occurrence) throw new Error(`No occurrence fixture for ${occurrenceId}:${occurrenceYear}`)

  const courseUnit = COURSE_UNITS.find((unit) => unit.id === occurrence.courseUnitId)
  if (!courseUnit) throw new Error(`No course unit fixture for occurrence ${occurrenceId}:${occurrenceYear}`)

  return {
    occurrence: {
      id: occurrence.id,
      year: occurrence.year,
      semester: occurrence.semester,
      courseUnit: {
        id: courseUnit.id,
        acronym: courseUnit.acronym,
        name: courseUnit.name,
      },
    },
    enrolling,
    adminState,
  }
}

export function makeRequest({
  id,
  userId,
  options,
  status = 'PENDING',
  adminState = 'UNTREATED',
  createdAt = new Date('2026-02-01T10:00:00.000Z'),
}: {
  id: string
  userId: string
  options: EnrollmentRequestOption[]
  status?: EnrollmentRequest['status']
  adminState?: EnrollmentRequest['adminState']
  createdAt?: Date
}): EnrollmentRequest {
  return { id, userId, status, adminState, createdAt, updatedAt: createdAt, options }
}

export const MY_REQUEST = makeRequest({
  id: 'req-mine',
  userId: TEST_USER.id,
  options: [occurrenceOption(587177, 2025, true)],
  createdAt: new Date('2026-02-02T10:00:00.000Z'),
})

export const OTHER_REQUEST = makeRequest({
  id: 'req-other',
  userId: OTHER_USER_ID,
  options: [occurrenceOption(587179, 2025, false)],
  createdAt: new Date('2026-02-03T10:00:00.000Z'),
})

export const CANCELLED_REQUEST = makeRequest({
  id: 'req-cancelled',
  userId: TEST_USER.id,
  status: 'CANCELLED',
  options: [occurrenceOption(587178, 2024, false)],
  createdAt: new Date('2026-01-01T10:00:00.000Z'),
})

export const DEFAULT_REQUESTS = [MY_REQUEST, OTHER_REQUEST, CANCELLED_REQUEST]

export const OPEN_PERIODS: ExchangePeriod[] = OCCURRENCES.map((occurrence) => ({
  id: `open-${occurrence.id}-${occurrence.year}`,
  occurrenceId: occurrence.id,
  occurrenceYear: occurrence.year,
  startsAt: new Date('2000-01-01T00:00:00.000Z'),
  endsAt: new Date('2100-01-01T00:00:00.000Z'),
}))

export const CLOSED_PERIODS: ExchangePeriod[] = OCCURRENCES.map((occurrence) => ({
  id: `closed-${occurrence.id}-${occurrence.year}`,
  occurrenceId: occurrence.id,
  occurrenceYear: occurrence.year,
  startsAt: new Date('1990-01-01T00:00:00.000Z'),
  endsAt: new Date('1991-01-01T00:00:00.000Z'),
}))

/** By default the signed-in admin (`TEST_USER`) has every occurrence fixture in scope. */
export const DEFAULT_OCCURRENCE_SCOPES: Record<string, OccurrenceKey[]> = {
  [TEST_USER.id]: OCCURRENCES.map((occurrence) => ({ id: occurrence.id, year: occurrence.year })),
}

export function createSharedEnrollmentRequestRepositories({
  requests = DEFAULT_REQUESTS,
  occurrenceScopes = DEFAULT_OCCURRENCE_SCOPES,
  courseScopes = {},
  roles = { [TEST_USER.id]: TEST_USER.role },
  occurrencesWithoutClasses = [],
  adminEnrollments = [],
}: {
  requests?: EnrollmentRequest[]
  occurrenceScopes?: Record<string, OccurrenceKey[]>
  courseScopes?: Record<string, number[]>
  roles?: Record<string, UserRole>
  occurrencesWithoutClasses?: OccurrenceKey[]
  adminEnrollments?: FakeEnrollment[]
} = {}) {
  const store = new Map(requests.map((request) => [request.id, structuredClone(request)]))
  let nextId = 1

  const enrollmentRequestRepository: EnrollmentRequestRepository = {
    async findByUserId(userId) {
      return [...store.values()]
        .filter((request) => request.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    },
    async findById(id) {
      return store.get(id) ?? null
    },
    async create({ userId, options }) {
      for (const option of options) {
        // Only options still waiting on a decidable request block a new
        // request: a decided, withdrawn or final request frees the occurrence,
        // like the Prisma repository.
        const duplicate = [...store.values()].some(
          (request) =>
            request.userId === userId &&
            isDecidableAdminEnrollmentRequest(request) &&
            request.options.some(
              (existing) =>
                existing.adminState === 'UNTREATED' &&
                existing.occurrence.id === option.occurrenceId &&
                existing.occurrence.year === option.occurrenceYear,
            ),
        )
        if (duplicate) {
          return {
            kind: 'duplicate' as const,
            occurrenceId: option.occurrenceId,
            occurrenceYear: option.occurrenceYear,
          }
        }
      }

      const createdAt = new Date()
      const request: EnrollmentRequest = {
        id: `req-created-${nextId++}`,
        userId,
        status: 'PENDING',
        adminState: 'UNTREATED',
        createdAt,
        updatedAt: createdAt,
        options: options.map((option) =>
          occurrenceOption(option.occurrenceId, option.occurrenceYear, option.enrolling),
        ),
      }

      store.set(request.id, request)
      return { kind: 'created' as const, request }
    },
    async withdraw(id) {
      const request = store.get(id)
      if (!request || !isDecidableAdminEnrollmentRequest(request)) return 'not-pending' as const
      // A decision is final: the whole request cannot be "cancelled" anymore.
      // Options the student cancelled beforehand are not admin decisions.
      if (request.options.some((option) => option.adminState === 'TREATED' || option.adminState === 'REJECTED'))
        return 'partially-decided' as const

      for (const option of request.options) option.adminState = 'CANCELLED'
      request.status = 'CANCELLED'
      request.updatedAt = new Date()
      return 'withdrawn' as const
    },
    async cancelOption(id, option) {
      const request = store.get(id)
      if (!request) return { kind: 'not-found' as const }
      if (!isDecidableAdminEnrollmentRequest(request)) return { kind: 'not-pending' as const }

      const target = request.options.find(
        (candidate) =>
          candidate.occurrence.id === option.occurrenceId && candidate.occurrence.year === option.occurrenceYear,
      )
      if (!target) return { kind: 'not-found' as const }
      if (target.adminState !== 'UNTREATED') return { kind: 'already-decided' as const }

      target.adminState = 'CANCELLED'
      const state = summariseEnrollmentRequest(request.options, request.adminState)
      request.status = state.status
      request.adminState = state.adminState
      request.updatedAt = new Date()
      return { kind: 'cancelled' as const, request }
    },
  }

  // Same store as the student repository, so a withdrawal is visible to the admin.
  const adminEnrollmentRequestRepository = createFakeAdminEnrollmentRequestRepository(store, {
    occurrenceScopes,
    courseScopes,
    roles,
    occurrencesWithoutClasses,
    enrollments: adminEnrollments,
  })

  return { enrollmentRequestRepository, adminEnrollmentRequestRepository, store }
}

export function createFakeEnrollmentRepository(
  enrolled: Array<{ userId: string; occurrenceId: number; occurrenceYear: number }> = [],
): EnrollmentRepository {
  const keys = new Set(enrolled.map((row) => `${row.userId}:${row.occurrenceId}:${row.occurrenceYear}`))

  return {
    findByUserId: async () => [],
    sharesOccurrence: async () => false,
    isEnrolledInOccurrence: async (userId, occurrenceId, occurrenceYear) =>
      keys.has(`${userId}:${occurrenceId}:${occurrenceYear}`),
    // This harness tracks occurrences, not classes; no exchange test uses it.
    isEnrolledInClass: async () => false,
    replaceForUser: async () => ({ kind: 'replaced', written: 0 }),
    getSyncState: async () => ({ initialized: true, syncedAt: Date.now() }),
    refreshForUser: async () => ({ kind: 'replaced', written: 0 }),
    fillForUserIfEmpty: async () => ({ kind: 'skipped' }),
  }
}

export type RouteMethod = HttpMethod
export type RouteResponse = ApiResponse
export type RouteRequestOptions = RequestOptions

export function createRouteRequest(app: App) {
  return (method: HttpMethod, path: string, options: RequestOptions = {}): Promise<ApiResponse> =>
    request(app, path, { ...options, method })
}

export type EnrollmentRequestsAppOptions = {
  requests?: EnrollmentRequest[]
  exchangePeriods?: ExchangePeriod[]
  enrolledOccurrences?: Array<{ userId: string; occurrenceId: number; occurrenceYear: number }>
  /** `AdminOccurrence` rows: admin user id → pairs. Defaults to every occurrence for the signed-in user. */
  occurrenceScopes?: Record<string, OccurrenceKey[]>
  /** `AdminCourse` rows: admin user id → course ids. */
  courseScopes?: Record<string, number[]>
  /** Occurrences with no classes: accepting an enroll option on them answers `occurrence-has-no-classes`. */
  occurrencesWithoutClasses?: OccurrenceKey[]
  /** The `Enrollment` table seen by the admin decisions. Mutated by accept, so tests can assert on it. */
  adminEnrollments?: FakeEnrollment[]
  /** The student's sync marker; defaults to just synced. */
  syncedAt?: number
  scheduleSync?: ScheduleSync
  role?: UserRole
}

export function createEnrollmentRequestsApp({
  requests = DEFAULT_REQUESTS,
  exchangePeriods = OPEN_PERIODS,
  enrolledOccurrences = [],
  occurrenceScopes = DEFAULT_OCCURRENCE_SCOPES,
  courseScopes,
  occurrencesWithoutClasses = [],
  adminEnrollments = [],
  syncedAt = Date.now(),
  scheduleSync,
  role,
}: EnrollmentRequestsAppOptions = {}) {
  const { enrollmentRequestRepository, adminEnrollmentRequestRepository } = createSharedEnrollmentRequestRepositories({
    requests,
    occurrenceScopes,
    courseScopes,
    roles: { [TEST_USER.id]: role ?? TEST_USER.role },
    occurrencesWithoutClasses,
    adminEnrollments,
  })
  const app = createApp({
    scheduleSync,
    repositories: {
      enrollmentRequestRepository,
      enrollmentRepository: {
        ...createFakeEnrollmentRepository(enrolledOccurrences),
        getSyncState: async () => ({ initialized: true, syncedAt }),
      },
      occurrenceRepository: createFakeOccurrenceRepository(),
      exchangePeriodsRepository: createFakeExchangePeriodsRepository({ exchangePeriods }),
      sessionRepository: createFakeSessions(role ? { ...TEST_USER, role } : undefined),
      adminEnrollmentRequestRepository,
    },
  })

  return { app, request: createRouteRequest(app) }
}
