import type { CourseRepository } from '@/domain/ports/course.repository'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { EligibleOccurrenceRepository } from '@/domain/ports/eligible-occurrence.repository'
import type {
  EnrollmentRepository,
  FillEnrollmentsResult,
  ReplaceEnrollmentsResult,
  StudentEnrollment,
} from '@/domain/ports/enrollment.repository'
import type { PlannerState, PlannerStateRepository } from '@/domain/ports/planner-state.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'
import type { SettingsRepository } from '@/domain/ports/settings.repository'
import type { StudentCourseMetadataRepository } from '@/domain/ports/student-course-metadata.repository'
import type { StudentCourseMetadataSource } from '@/domain/ports/student-course-metadata.source'
import { createApp } from '@/main'
import type { App } from '@/main'

import type { AuthUser } from '@/core/auth/user'

import { TEST_USER, createFakeSessions } from './auth-test-utils'
import { createFakeCourseRepository, createFakeSettingsRepository } from './catalog-test-utils'
import { createRequester, request } from './http-test-utils'
import type { ApiResponse, RequestOptions } from './http-test-utils'

// Shared harness for the `/v1/users/me/*` route tests. Like `catalog-test-utils`,
// it drives the real app through `app.handle(request)` with fake repositories:
// no listener and no database. `student-test-utils` builds on `createGet`.
// The request itself is built by `http-test-utils`.

type GetOptions = Pick<RequestOptions, 'cookie' | 'headers'>

/** A `get(path)` bound to `app`, signed in as the test session unless told otherwise. */
export function createGet(app: App) {
  return async (path: string, options: GetOptions = {}): Promise<ApiResponse> => request(app, path, options)
}

/**
 * `enrollmentRepository` only needs `findByUserId`; `sharesOccurrence` defaults
 * to "no", for the `/users/me/*` tests that never reach it.
 */
export function createUsersApp(
  enrollmentRepository: Pick<EnrollmentRepository, 'findByUserId'> & Partial<EnrollmentRepository> = {
    findByUserId: async () => [],
  },
  eligibleOccurrenceRepository: Partial<EligibleOccurrenceRepository> = { findByUserId: async () => [] },
  exchangeRepository: Partial<ExchangeRepository> = {},
  sessionUser: AuthUser = TEST_USER,
  // Defaults to an empty Sigarra answer so tests that do not care about the
  // first-visit auto sync never log an "unconfigured" warning.
  scheduleSync: ScheduleSync = { fetchEnrollments: async () => [] },
) {
  const app = createApp({
    scheduleSync,
    repositories: {
      enrollmentRepository: {
        sharesOccurrence: async () => false,
        isEnrolledInOccurrence: async () => false,
        isEnrolledInClass: async () => false,
        findClassIdsByUserId: async () => [],
        getSyncState: async () => ({ initialized: true, syncedAt: Date.now() }),
        refreshForUser: async () => ({ kind: 'replaced', written: 0 }),
        replaceForUser: async () => ({ kind: 'replaced', written: 0 }),
        fillForUserIfEmpty: async () => ({ kind: 'skipped' }),
        ...enrollmentRepository,
      },
      eligibleOccurrenceRepository: {
        findByUserId: async () => [],
        ...eligibleOccurrenceRepository,
      },
      exchangeRepository: {
        findForUser: async () => ({ current: 1, hasNext: false, hasPrevious: false, data: [] }),
        verifyCycleParticipant: async () => ({ kind: 'token-not-found' }),
        resolveVerificationTarget: async () => ({ kind: 'token-not-found' }),
        findRelated: async () => ({ current: 1, hasNext: false, hasPrevious: false, data: [] }),
        findMarketplace: async () => ({ current: 1, hasNext: false, hasPrevious: false, data: [] }),
        findById: async () => null,
        createOffer: async () => {
          throw new Error('createOffer is not implemented by this fake')
        },
        createDirectExchange: async () => {
          throw new Error('createDirectExchange is not implemented by this fake')
        },
        materialiseCycle: async () => {
          throw new Error('materialiseCycle is not implemented by this fake')
        },
        cancelOffer: async () => {
          throw new Error('cancelOffer is not implemented by this fake')
        },
        acceptCycle: async () => {
          throw new Error('acceptCycle is not implemented by this fake')
        },
        withdrawClaim: async () => {
          throw new Error('withdrawClaim is not implemented by this fake')
        },
        updateMessage: async () => {
          throw new Error('updateMessage is not implemented by this fake')
        },
        revalidateCycle: async () => {
          throw new Error('revalidateCycle is not implemented by this fake')
        },
        ...exchangeRepository,
      },
      sessionRepository: createFakeSessions(sessionUser),
    },
  })

  return { app, get: createGet(app) }
}

/**
 * An enrollment repository whose `replaceForUser` records every call and
 * answers with `result`. The other methods are inert: the refresh route only
 * uses `replaceForUser`.
 */
export function createFakeEnrollmentReplacer(result: ReplaceEnrollmentsResult = { kind: 'replaced', written: 0 }) {
  const replacements: Array<{ userId: string; enrollments: ScheduleEnrollment[] }> = []

  const repository: EnrollmentRepository = {
    findByUserId: async () => [],
    sharesOccurrence: async () => false,
    isEnrolledInOccurrence: async () => false,
    isEnrolledInClass: async () => false,
    findClassIdsByUserId: async () => [],
    getSyncState: async () => ({ initialized: true, syncedAt: Date.now() }),
    refreshForUser: async () => ({ kind: 'replaced', written: 0 }),
    fillForUserIfEmpty: async () => ({ kind: 'skipped' }),
    replaceForUser: async (userId, enrollments) => {
      replacements.push({ userId, enrollments })
      return result
    },
  }

  return { repository, replacements }
}

/**
 * A mutable enrollment repository for auto-sync route tests.
 * `read` controls what `findByUserId` returns; `fillForUserIfEmpty` records
 * every call and answers with `fillResult` (default: filled with the fetched
 * row count), calling `onFill` before answering so a test can flip its `read`
 * switch. `refreshForUser` does the same with `refreshes` and `onRefresh`.
 */
export function createFakeEnrollmentSync({
  read = () => [],
  hasSynced = () => read().length > 0,
  syncedAt = () => Date.now(),
  fillResult,
  onFill,
  onRefresh,
}: {
  read?: () => StudentEnrollment[]
  /** Defaults to "initialized once rows exist", mirroring the real marker. */
  hasSynced?: () => boolean
  /** The marker of an initialized student; defaults to just synced. */
  syncedAt?: () => number | null
  fillResult?: FillEnrollmentsResult | ((userId: string, enrollments: ScheduleEnrollment[]) => FillEnrollmentsResult)
  onFill?: (userId: string, enrollments: ScheduleEnrollment[]) => void
  onRefresh?: (userId: string, enrollments: ScheduleEnrollment[]) => void
} = {}) {
  const fills: Array<{ userId: string; enrollments: ScheduleEnrollment[] }> = []
  const refreshes: Array<{ userId: string; enrollments: ScheduleEnrollment[] }> = []

  const repository: EnrollmentRepository = {
    findByUserId: async () => read(),
    sharesOccurrence: async () => false,
    isEnrolledInOccurrence: async () => false,
    isEnrolledInClass: async () => false,
    findClassIdsByUserId: async () => [],
    getSyncState: async () =>
      hasSynced() ? { initialized: true, syncedAt: syncedAt() } : { initialized: false, syncedAt: null },
    refreshForUser: async (userId, enrollments) => {
      refreshes.push({ userId, enrollments })
      onRefresh?.(userId, enrollments)
      return { kind: 'replaced', written: enrollments.length }
    },
    replaceForUser: async () => ({ kind: 'replaced', written: 0 }),
    fillForUserIfEmpty: async (userId, enrollments) => {
      fills.push({ userId, enrollments })
      onFill?.(userId, enrollments)
      if (typeof fillResult === 'function') return fillResult(userId, enrollments)
      return fillResult ?? { kind: 'filled', written: enrollments.length }
    },
  }

  return { repository, fills, refreshes }
}

/**
 * An in-memory `PlannerStateRepository` keyed like the table, by (user, year).
 * Each `save` stamps the next tick of a fake clock, so tests can see
 * `updatedAt` move forward. `rows` exposes the store for assertions.
 */
export function createFakePlannerStates(seed: Array<PlannerState & { userId: string }> = []) {
  const rows = new Map<string, PlannerState & { userId: string }>()
  const key = (userId: string, year: number) => `${userId}:${year}`
  for (const row of seed) rows.set(key(row.userId, row.year), row)
  let clock = Date.parse('2026-12-01T10:00:00.000Z')

  const repository: PlannerStateRepository = {
    find: async (userId, year) => {
      const row = rows.get(key(userId, year))
      return row ? { year: row.year, state: row.state, updatedAt: row.updatedAt } : null
    },
    save: async (userId, year, state) => {
      clock += 1000
      const row = { userId, year, state, updatedAt: new Date(clock) }
      rows.set(key(userId, year), row)
      return { year, state, updatedAt: row.updatedAt }
    },
    delete: async (userId, year) => {
      rows.delete(key(userId, year))
    },
  }

  return { repository, rows, key }
}

/** The real app with a planner-state repository; `get`/`put`/`del` are signed in by default. */
export function createPlannerStateApp(
  plannerStates: PlannerStateRepository = createFakePlannerStates().repository,
  settings: SettingsRepository = createFakeSettingsRepository(),
) {
  const app = createApp({
    repositories: {
      sessionRepository: createFakeSessions(),
      plannerStateRepository: plannerStates,
      settingsRepository: settings,
    },
  })

  return { app, ...createRequester(app) }
}

/** The real app with a fake schedule source and a recording enrollment repository. */
export function createScheduleRefreshApp({
  sync,
  enrollments = createFakeEnrollmentReplacer().repository,
  metadataSource = { fetchCourses: async () => ({ kind: 'ok', courses: [] }) },
  metadataRepository = {
    find: async () => null,
    replaceForStudent: async () => ({ written: 0 }),
  },
  courses = createFakeCourseRepository({ courses: [] }),
}: {
  sync: ScheduleSync
  enrollments?: EnrollmentRepository
  metadataSource?: StudentCourseMetadataSource
  metadataRepository?: StudentCourseMetadataRepository
  courses?: CourseRepository
}) {
  const app = createApp({
    scheduleSync: sync,
    studentCourseMetadataSync: metadataSource,
    repositories: {
      sessionRepository: createFakeSessions(),
      enrollmentRepository: enrollments,
      courseRepository: courses,
      studentCourseMetadataRepository: metadataRepository,
    },
  })

  return {
    app,
    put: (path: string, options: Pick<RequestOptions, 'cookie'> = {}) =>
      request(app, path, { ...options, method: 'PUT' }),
  }
}
