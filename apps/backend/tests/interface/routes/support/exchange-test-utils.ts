import type { AuthUser, UserRole } from '@/core/auth/user'
import type {
  AdminExchangeCycleSummary,
  AdminExchangeDecision,
  AdminExchangeDecisionTarget,
  AdminExchangeFilters,
  AdminExchangeListItem,
  AdminExchangePage,
  AdminExchangeRepository,
  AdminExchangeStatistics,
  AdminMarketplaceFilters,
  AdminMarketplaceItem,
  AdminMarketplacePage,
  AdminUrgentAssignmentTarget,
} from '@/domain/ports/admin-exchange.repository'
import type { ClassRepository, ClassWithSlots } from '@/domain/ports/class.repository'
import type { EnrollmentRepository, StudentEnrollment } from '@/domain/ports/enrollment.repository'
import type { ExchangePeriod } from '@/domain/ports/exchange-period.repository'
import type {
  ExchangeCycle,
  ExchangeItem,
  ExchangeRepository,
  ExchangeRequest,
  RelatedOfferFilters,
  NewExchangeOffer,
} from '@/domain/ports/exchange.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'
import { createApp } from '@/main'

import { ADMIN, TEST_USER, createFakeSessions, createFakeUsers } from './auth-test-utils'
import { OCCURRENCES, createFakeExchangePeriodsRepository, createFakeOccurrenceRepository } from './catalog-test-utils'
import { createRequester } from './http-test-utils'

// Shared harness for the `/v1/exchanges` write/detail route tests. Like the
// other feature harnesses it drives the real app through `app.handle(request)`
// with in-memory repositories, so tests assert HTTP behaviour without a
// database.

/** Classes the fake write validates against — two classes of occurrence 587177/2025. */
export const FROM_CLASS_ID = 501
export const TO_CLASS_ID = 504
export const FROM_CLASS_NAME = '1LEIC01'
export const TO_CLASS_NAME = '1LEIC06'

const CLASS_OCCURRENCES: Record<number, { occurrenceId: number; occurrenceYear: number }> = {
  [FROM_CLASS_ID]: { occurrenceId: 587177, occurrenceYear: 2025 },
  [TO_CLASS_ID]: { occurrenceId: 587177, occurrenceYear: 2025 },
}

const DEFAULT_CLASSES: ClassWithSlots[] = [
  {
    id: FROM_CLASS_ID,
    ...CLASS_OCCURRENCES[FROM_CLASS_ID]!,
    name: FROM_CLASS_NAME,
    vacancies: null,
    filteredTeachers: [],
    slots: [],
  },
  {
    id: TO_CLASS_ID,
    ...CLASS_OCCURRENCES[TO_CLASS_ID]!,
    name: TO_CLASS_NAME,
    vacancies: null,
    filteredTeachers: [],
    slots: [],
  },
]

/** Every occurrence is open by default, so a creation test only opts into a closed period. */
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

type DirectMove = Pick<ExchangeItem, 'userId' | 'occurrenceId' | 'occurrenceYear' | 'fromClassId' | 'toClassId'>

/** Order-independent identity of a set of direct exchange moves. */
const directKey = (moves: readonly DirectMove[]) =>
  moves
    .map((move) => `${move.userId}|${move.occurrenceId}|${move.occurrenceYear}|${move.fromClassId}|${move.toClassId}`)
    .sort()
    .join(';')

function makeOffer(input: NewExchangeOffer, id: string): ExchangeRequest {
  const now = new Date('2026-11-29T10:00:00.000Z')
  return {
    id,
    creatorId: input.creatorId,
    targetUserId: null,
    type: input.type,
    status: 'OPEN',
    message: input.message,
    occurrenceId: input.occurrenceId,
    occurrenceYear: input.occurrenceYear,
    fromClassId: input.fromClassId,
    toClassId: input.toClassId,
    createdAt: now,
    updatedAt: now,
    cycle: null,
  }
}

/** A second student, for flows where someone other than the creator acts on an offer. */
export const CLAIMER: AuthUser = {
  id: 'up202099998',
  name: 'Bruno Costa',
  email: 'up202099998@up.pt',
  role: 'USER',
}

/** A student who is neither the creator nor the claimer of any offer. */
export const STRANGER: AuthUser = {
  id: 'up202099997',
  name: 'Carla Dias',
  email: 'up202099997@up.pt',
  role: 'USER',
}

/** An admin who is not part of any offer (`ADMIN` is the creator with admin rights). */
export const OTHER_ADMIN: AuthUser = { ...STRANGER, role: 'ADMIN' }

/** An open marketplace offer by `TEST_USER`, from `FROM_CLASS_ID` to `TO_CLASS_ID`. */
export function buildOffer(overrides: Partial<ExchangeRequest> = {}): ExchangeRequest {
  return {
    ...makeOffer(
      {
        creatorId: TEST_USER.id,
        type: 'MARKETPLACE',
        message: null,
        occurrenceId: 587177,
        occurrenceYear: 2025,
        fromClassId: FROM_CLASS_ID,
        toClassId: TO_CLASS_ID,
        replace: false,
      },
      'offer-1',
    ),
    ...overrides,
  }
}

/** The instant the fake `acceptCycle` stamps on accepted items. */
export const ACCEPTED_AT = new Date('2026-12-01T10:00:00.000Z')

/** The instant the fake `revalidateCycle` stamps on a valid cycle. */
export const REVALIDATED_AT = new Date('2026-12-11T10:00:00.000Z')

/** The PENDING cycle a claim of `offer` by `secondParticipantId` produces. */
function buildCycle(
  offer: ExchangeRequest,
  secondParticipantId: string,
  origin: ExchangeCycle['origin'],
): ExchangeCycle {
  const now = new Date('2026-11-30T10:00:00.000Z')
  const move = { occurrenceId: offer.occurrenceId, occurrenceYear: offer.occurrenceYear }
  return {
    id: offer.cycle ? `${offer.cycle.id}-reclaimed` : `cycle-${offer.id}`,
    status: 'PENDING',
    adminState: 'UNTREATED',
    origin,
    lastValidatedAt: null,
    createdAt: now,
    updatedAt: now,
    items: [
      {
        ...move,
        userId: offer.creatorId,
        fromClassId: offer.fromClassId,
        toClassId: offer.toClassId,
        status: 'PENDING',
        acceptedAt: null,
        statusReason: null,
      },
      {
        ...move,
        userId: secondParticipantId,
        fromClassId: offer.toClassId,
        toClassId: offer.fromClassId,
        status: 'PENDING',
        acceptedAt: null,
        statusReason: null,
      },
    ],
  }
}

/** `buildOffer()` already claimed by `CLAIMER`: `MATCHED`, with a `PENDING` cycle. */
export function buildClaimedOffer(): ExchangeRequest {
  const offer = buildOffer({ status: 'MATCHED', targetUserId: CLAIMER.id })
  return { ...offer, cycle: buildCycle(offer, CLAIMER.id, 'MARKETPLACE') }
}

export type ExchangesAppOptions = {
  sessionUser?: AuthUser
  offers?: ExchangeRequest[]
  exchangePeriods?: ExchangePeriod[]
  verifyCycleParticipant?: ExchangeRepository['verifyCycleParticipant']
  resolveVerificationTarget?: ExchangeRepository['resolveVerificationTarget']
  /** Class ids enrolled per user; defaults to the test user's `fromClass`. */
  enrolledClassIds?: Record<string, number[]>
  /** Full enrollments per user, with slots, for the revalidation timetable check. */
  enrollments?: Record<string, StudentEnrollment[]>
  /** Classes the revalidation and direct creation read, with their slots. */
  classes?: ClassWithSlots[]
  /** Fresh Sigarra assignments; defaults to each user's locally enrolled classes. */
  scheduleSync?: ScheduleSync
  /** Users the fake user repository knows besides the session user. */
  knownUsers?: AuthUser[]
  /** Injected by `createAdminExchangesApp`; the exchange routes do not need it. */
  adminExchangeRepository?: AdminExchangeRepository
}

export function createExchangesApp({
  sessionUser = TEST_USER,
  offers = [],
  exchangePeriods = OPEN_PERIODS,
  verifyCycleParticipant = async () => ({ kind: 'token-not-found' }),
  resolveVerificationTarget = async () => ({ kind: 'ok', cycleId: 'cycle-offer-1', items: [] }),
  enrolledClassIds = { [TEST_USER.id]: [FROM_CLASS_ID] },
  enrollments = {},
  classes = [],
  scheduleSync: providedScheduleSync,
  knownUsers = [],
  adminExchangeRepository,
}: ExchangesAppOptions = {}) {
  const classRows = classes.length > 0 ? classes : DEFAULT_CLASSES
  const defaultScheduleSync: ScheduleSync = {
    fetchEnrollments: async (userId) =>
      (enrolledClassIds[userId] ?? []).flatMap((classId) => {
        const classRow = classRows.find((row) => row.id === classId)
        return classRow
          ? [{ occurrenceId: classRow.occurrenceId, occurrenceYear: classRow.occurrenceYear, className: classRow.name }]
          : []
      }),
  }
  const scheduleSync = providedScheduleSync ?? defaultScheduleSync
  const localClassIds = new Map(Object.entries(enrolledClassIds).map(([userId, ids]) => [userId, [...ids]]))
  const enrollmentReplacements: Array<{ userId: string; classIds: number[] }> = []
  const store = new Map(offers.map((offer) => [offer.id, structuredClone(offer)]))
  const relatedCalls: RelatedOfferFilters[] = []
  let nextId = store.size + 1
  // The ExchangeItem.statusReason the fake cancel wrote, by cycle id; the
  // domain `ExchangeItem` does not expose it.
  const cancelReasons = new Map<string, string>()

  const exchangeRepository: ExchangeRepository = {
    verifyCycleParticipant,
    resolveVerificationTarget,
    async findForUser(userId) {
      const data = [...store.values()].filter((offer) => offer.creatorId === userId || offer.targetUserId === userId)
      return { current: 1, hasNext: false, hasPrevious: false, data }
    },
    async findMarketplace(filters) {
      return { current: filters.page, hasNext: false, hasPrevious: filters.page > 1, data: [] }
    },
    async findRelated(filters) {
      relatedCalls.push(filters)
      const data = [...store.values()]
        .filter((offer) => offer.id !== filters.offer.id)
        .map(({ id, type, creatorId, status, occurrenceId, occurrenceYear, fromClassId, toClassId, createdAt }) => ({
          id,
          type,
          status,
          occurrenceId,
          occurrenceYear,
          fromClassId,
          toClassId,
          createdAt,
          creator: { id: creatorId, name: creatorId },
        }))
      return { current: filters.page, hasNext: false, hasPrevious: filters.page > 1, data }
    },
    async findById(id) {
      return store.get(id) ?? null
    },
    async createOffer(input) {
      const from = CLASS_OCCURRENCES[input.fromClassId]
      const to = CLASS_OCCURRENCES[input.toClassId]
      const belongs = (row: (typeof CLASS_OCCURRENCES)[number] | undefined) =>
        row?.occurrenceId === input.occurrenceId && row.occurrenceYear === input.occurrenceYear
      if (!belongs(from) || !belongs(to)) return { kind: 'invalid-class' }

      const duplicates = [...store.values()].filter(
        (offer) =>
          offer.creatorId === input.creatorId &&
          offer.status === 'OPEN' &&
          offer.occurrenceId === input.occurrenceId &&
          offer.occurrenceYear === input.occurrenceYear &&
          offer.fromClassId === input.fromClassId &&
          offer.toClassId === input.toClassId,
      )

      if (input.replace) {
        for (const offer of duplicates) {
          offer.status = 'CANCELLED'
          offer.updatedAt = new Date()
        }
      } else if (duplicates.length > 0) {
        return { kind: 'duplicate' }
      }

      const offer = makeOffer(input, `offer-${nextId++}`)
      store.set(offer.id, offer)
      return { kind: 'created', offer }
    },
    // Writes the offer and its cycle in one step. The duplicate rule is owned
    // by the Prisma repository and covered in tests/integration; this fake only
    // answers `duplicate` for an exact repeat involving the creator, so the
    // route's 409 mapping can be asserted.
    async createDirectExchange(input) {
      const key = directKey(input.items)
      const repeat = [...store.values()].find(
        (offer) =>
          offer.type === 'DIRECT' &&
          offer.cycle?.status === 'PENDING' &&
          directKey(offer.cycle.items) === key &&
          (offer.creatorId === input.creatorId || offer.targetUserId === input.creatorId),
      )
      const createdByOtherStudent = repeat !== undefined && repeat.creatorId !== input.creatorId
      if (repeat && (!input.replace || createdByOtherStudent)) {
        return { kind: 'duplicate', createdByOtherStudent }
      }
      if (repeat?.cycle) {
        repeat.status = 'CANCELLED'
        repeat.cycle.status = 'CANCELLED'
        for (const item of repeat.cycle.items) item.status = 'CANCELLED'
      }

      const [first] = input.items
      const id = `offer-${nextId++}`
      const now = new Date('2026-12-13T10:00:00.000Z')
      const offer: ExchangeRequest = {
        id,
        creatorId: input.creatorId,
        targetUserId: input.targetUserId,
        type: 'DIRECT',
        status: 'MATCHED',
        message: null,
        occurrenceId: first.occurrenceId,
        occurrenceYear: first.occurrenceYear,
        fromClassId: first.fromClassId,
        toClassId: first.toClassId,
        createdAt: now,
        updatedAt: now,
        cycle: {
          id: `cycle-${id}`,
          status: 'PENDING',
          adminState: 'UNTREATED',
          origin: 'DIRECT',
          lastValidatedAt: null,
          createdAt: now,
          updatedAt: now,
          items: input.items.map((item) => ({ ...item, status: 'PENDING', acceptedAt: null, statusReason: null })),
        },
      }
      store.set(id, offer)
      return { kind: 'created', offer: structuredClone(offer) }
    },
    // Mirrors the repository's type and status checks, which the message route
    // relies on.
    async updateMessage(input) {
      const offer = store.get(input.offerId)
      if (!offer) return { kind: 'offer-not-found' }
      if (offer.type !== 'URGENT') return { kind: 'not-urgent', type: offer.type }
      if (offer.status !== 'OPEN') return { kind: 'offer-not-open', status: offer.status }

      offer.message = input.message
      offer.updatedAt = new Date()
      return { kind: 'updated', offer: structuredClone(offer) }
    },
    // Only the write: the use case already rejects a non-OPEN or claimed offer
    // before calling this. Flips the offer to MATCHED and attaches a PENDING
    // cycle with the creator's move and its reverse.
    async materialiseCycle(input) {
      const offer = store.get(input.offerId)
      if (!offer) return { kind: 'offer-not-found' }

      offer.status = 'MATCHED'
      offer.targetUserId = input.secondParticipantId
      offer.cycle = buildCycle(offer, input.secondParticipantId, input.origin)
      return { kind: 'created', cycle: offer.cycle }
    },
    // Mirrors the repository's state checks, which the cancel route relies on.
    async cancelOffer(input) {
      const offer = store.get(input.offerId)
      if (!offer) return { kind: 'offer-not-found' }
      if (offer.status === 'CANCELLED' || offer.status === 'EXPIRED') {
        return { kind: 'offer-closed', status: offer.status }
      }

      const cycle = offer.cycle?.status === 'CANCELLED' ? null : offer.cycle
      if (cycle?.status === 'ACCEPTED') return { kind: 'cycle-accepted' }

      if (cycle) {
        cancelReasons.set(cycle.id, input.reason)
        cycle.status = 'CANCELLED'
        for (const item of cycle.items) item.status = 'CANCELLED'
      }
      offer.status = 'CANCELLED'
      return { kind: 'cancelled', offer: structuredClone(offer) }
    },
    // Mirrors the repository's state checks, which the withdraw-claim route relies on.
    async withdrawClaim(input) {
      const offer = store.get(input.offerId)
      if (!offer) return { kind: 'offer-not-found' }
      const cycle = offer.status === 'MATCHED' && offer.cycle?.status !== 'CANCELLED' ? offer.cycle : null
      if ((cycle?.id ?? null) !== input.cycleId) return { kind: 'claim-changed' }
      if (!cycle) return { kind: 'no-live-cycle' }
      if (cycle.status === 'ACCEPTED') return { kind: 'cycle-accepted' }

      cancelReasons.set(cycle.id, input.reason)
      cycle.status = 'CANCELLED'
      for (const item of cycle.items) item.status = 'CANCELLED'
      offer.status = 'OPEN'
      offer.targetUserId = null
      return { kind: 'withdrawn', offer: structuredClone(offer) }
    },
    async acceptCycle(input) {
      const offer = store.get(input.offerId)
      if (!offer) return { kind: 'offer-not-found' }

      const cycle = offer.cycle?.status === 'CANCELLED' ? null : offer.cycle
      if (!cycle) return { kind: 'no-live-cycle' }
      if (input.cycleId !== undefined && cycle.id !== input.cycleId) return { kind: 'claim-changed' }

      const own = cycle.items.filter((item) => item.userId === input.userId)
      if (own.length === 0) return { kind: 'not-participant' }

      for (const item of own.filter((item) => item.status === 'PENDING')) {
        item.status = 'ACCEPTED'
        item.acceptedAt = ACCEPTED_AT
      }
      if (cycle.items.every((item) => item.status === 'ACCEPTED')) cycle.status = 'ACCEPTED'
      return { kind: 'accepted', cycle: structuredClone(cycle) }
    },
    // Mirrors the repository's state checks and reasons, which the revalidate
    // route relies on.
    async revalidateCycle(input) {
      const offer = store.get(input.offerId)
      if (!offer) return { kind: 'offer-not-found' }

      const cycle = offer.cycle?.status === 'CANCELLED' ? null : offer.cycle
      if (!cycle) return { kind: 'no-live-cycle' }
      if (cycle.id !== input.cycleId) return { kind: 'cycle-changed' }
      if (cycle.status === 'ACCEPTED') return { kind: 'cycle-accepted' }

      if (input.invalidItems.length === 0) {
        cycle.lastValidatedAt = REVALIDATED_AT
        return { kind: 'validated', cycle: structuredClone(cycle) }
      }

      for (const item of cycle.items) {
        item.status = 'CANCELLED'
        item.statusReason = input.cancellationReason
      }
      for (const invalid of input.invalidItems) {
        const item = cycle.items.find(
          (candidate) =>
            candidate.userId === invalid.userId &&
            candidate.occurrenceId === invalid.occurrenceId &&
            candidate.occurrenceYear === invalid.occurrenceYear,
        )
        if (!item) continue
        item.status = 'INVALID'
        item.statusReason = invalid.reason
      }
      cycle.status = 'CANCELLED'
      offer.status = 'CANCELLED'
      return { kind: 'invalidated', cycle: structuredClone(cycle) }
    },
  }

  const enrollmentRepository: EnrollmentRepository = {
    findByUserId: async (userId) => enrollments[userId] ?? [],
    sharesOccurrence: async () => false,
    isEnrolledInOccurrence: async () => false,
    isEnrolledInClass: async (userId, classId) => (localClassIds.get(userId) ?? []).includes(classId),
    findClassIdsByUserId: async (userId) => [...(localClassIds.get(userId) ?? [])],
    replaceForUser: async () => ({ kind: 'replaced', written: 0 }),
    getSyncState: async () => ({ initialized: true, syncedAt: 0 }),
    refreshForUser: async (userId, fresh) => {
      const classIds: number[] = []
      const missing: ScheduleEnrollment[] = []
      for (const enrollment of fresh) {
        const classRow = classRows.find(
          (row) =>
            row.occurrenceId === enrollment.occurrenceId &&
            row.occurrenceYear === enrollment.occurrenceYear &&
            row.name === enrollment.className,
        )
        if (classRow) classIds.push(classRow.id)
        else missing.push(enrollment)
      }
      if (missing.length > 0) return { kind: 'missing-classes', missing }
      localClassIds.set(userId, classIds)
      enrollmentReplacements.push({ userId, classIds })
      return { kind: 'replaced', written: classIds.length }
    },
    fillForUserIfEmpty: async () => ({ kind: 'skipped' }),
  }

  const classRepository: ClassRepository = {
    findById: async (id) => classes.find((classRow) => classRow.id === id) ?? null,
    findByOccurrence: async (occurrenceId, occurrenceYear) =>
      classRows.filter(
        (classRow) => classRow.occurrenceId === occurrenceId && classRow.occurrenceYear === occurrenceYear,
      ),
    findStudentsByClassId: async () => [],
    findStudentsByOccurrence: async () => [],
  }

  const app = createApp({
    scheduleSync,
    repositories: {
      exchangeRepository,
      enrollmentRepository,
      occurrenceRepository: createFakeOccurrenceRepository(),
      exchangePeriodsRepository: createFakeExchangePeriodsRepository({ exchangePeriods }),
      sessionRepository: createFakeSessions(sessionUser),
      userRepository: {
        ...createFakeUsers(sessionUser),
        findById: async (id) => [sessionUser, ...knownUsers].find((user) => user.id === id) ?? null,
      },
      classRepository,
      ...(adminExchangeRepository ? { adminExchangeRepository } : {}),
    },
  })

  return { app, store, cancelReasons, relatedCalls, enrollmentReplacements, ...createRequester(app) }
}

// Admin exchange route fixtures and fake. The fake only records what the
// router forwarded and returns configured outcomes: scope, revalidation and
// cycle writes are owned by the real repository and covered by DB tests.

const ADMIN_FIXTURE_DATE = new Date('2026-12-20T10:00:00.000Z')
const ADMIN_CYCLE_SUMMARY: AdminExchangeCycleSummary = {
  id: 'cycle-list',
  status: 'PENDING',
  adminState: 'AWAITING_INFORMATION',
  origin: 'URGENT',
  itemCount: 2,
  acceptedItemCount: 1,
  invalidItemCount: 0,
  lastValidatedAt: ADMIN_FIXTURE_DATE,
  createdAt: ADMIN_FIXTURE_DATE,
  updatedAt: ADMIN_FIXTURE_DATE,
}

export const ADMIN_EXCHANGE_LIST_ITEM: AdminExchangeListItem = {
  id: 'offer-list',
  creatorId: TEST_USER.id,
  creatorName: TEST_USER.name,
  targetUserId: CLAIMER.id,
  type: 'URGENT',
  status: 'MATCHED',
  message: 'Overlapping lab',
  occurrenceId: 587177,
  occurrenceYear: 2025,
  fromClassId: FROM_CLASS_ID,
  toClassId: TO_CLASS_ID,
  createdAt: ADMIN_FIXTURE_DATE,
  updatedAt: ADMIN_FIXTURE_DATE,
  cycle: ADMIN_CYCLE_SUMMARY,
}

export const ADMIN_EXCHANGE_PAGE: AdminExchangePage = {
  requests: [ADMIN_EXCHANGE_LIST_ITEM],
  page: 2,
  pageSize: 5,
  total: 7,
  totalPages: 2,
}

export const ADMIN_EXCHANGE_STATISTICS: AdminExchangeStatistics = {
  total: 7,
  pending: 3,
  byType: { DIRECT: 1, MARKETPLACE: 4, URGENT: 2 },
  byAdminState: { UNTREATED: 2, TREATED: 3, REJECTED: 1, AWAITING_INFORMATION: 1 },
}

export const ADMIN_MARKETPLACE_ITEM: AdminMarketplaceItem = {
  id: 'offer-market',
  creatorId: TEST_USER.id,
  creatorName: TEST_USER.name,
  targetUserId: null,
  status: 'OPEN',
  adminState: null,
  occurrenceId: 587177,
  occurrenceYear: 2025,
  fromClassId: FROM_CLASS_ID,
  toClassId: TO_CLASS_ID,
  createdAt: ADMIN_FIXTURE_DATE,
}

export const ADMIN_MARKETPLACE_PAGE: AdminMarketplacePage = {
  offers: [ADMIN_MARKETPLACE_ITEM],
  page: 1,
  pageSize: 20,
  total: 1,
  totalPages: 1,
}

export type AdminDecisionAction = 'accept' | 'reject' | 'awaiting-information'

export type AdminExchangeAppOptions = ExchangesAppOptions & {
  role?: UserRole
  adminPage?: AdminExchangePage
  adminStatistics?: AdminExchangeStatistics
  marketplacePage?: AdminMarketplacePage
  /** Fallback decision for any offer id not named in `decisions`. */
  decision?: AdminExchangeDecision
  decisions?: Record<string, AdminExchangeDecision>
  decisionTarget?: AdminExchangeDecisionTarget
  assignmentTarget?: AdminUrgentAssignmentTarget
}

export function createAdminExchangesApp({
  role = 'ADMIN',
  adminPage = ADMIN_EXCHANGE_PAGE,
  adminStatistics = ADMIN_EXCHANGE_STATISTICS,
  marketplacePage = ADMIN_MARKETPLACE_PAGE,
  decision = { kind: 'not-found' },
  decisions = {},
  decisionTarget = { kind: 'ok', cycleId: 'cycle-reviewed', items: [] },
  assignmentTarget = { kind: 'ok' },
  sessionUser = { ...ADMIN, role },
  ...options
}: AdminExchangeAppOptions = {}) {
  const calls: {
    list: Array<{ adminUserId: string; filters: AdminExchangeFilters }>
    statistics: string[]
    marketplace: Array<{ adminUserId: string; filters: AdminMarketplaceFilters }>
    decisions: Array<{
      action: AdminDecisionAction
      adminUserId: string
      offerId: string
      expectedCycleId?: string
    }>
    decisionTargets: Array<{ adminUserId: string; offerId: string }>
    assignmentTargets: Array<{ adminUserId: string; offerId: string }>
  } = {
    list: [],
    statistics: [],
    marketplace: [],
    decisions: [],
    decisionTargets: [],
    assignmentTargets: [],
  }

  const decide = (action: AdminDecisionAction, adminUserId: string, offerId: string, expectedCycleId?: string) => {
    calls.decisions.push({ action, adminUserId, offerId, expectedCycleId })
    return structuredClone(decisions[offerId] ?? decision)
  }

  const adminExchangeRepository: AdminExchangeRepository = {
    async findForAdmin(adminUserId, filters) {
      calls.list.push({ adminUserId, filters })
      return structuredClone(adminPage)
    },
    async getStatisticsForAdmin(adminUserId) {
      calls.statistics.push(adminUserId)
      return structuredClone(adminStatistics)
    },
    async findMarketplaceForAdmin(adminUserId, filters) {
      calls.marketplace.push({ adminUserId, filters })
      return structuredClone(marketplacePage)
    },
    async resolveDecisionTarget(adminUserId, offerId) {
      calls.decisionTargets.push({ adminUserId, offerId })
      return structuredClone(decisionTarget)
    },
    async acceptForAdmin(adminUserId, offerId, expectedCycleId) {
      return decide('accept', adminUserId, offerId, expectedCycleId)
    },
    async rejectForAdmin(adminUserId, offerId, expectedCycleId) {
      return decide('reject', adminUserId, offerId, expectedCycleId)
    },
    async markAwaitingInformationForAdmin(adminUserId, offerId, expectedCycleId) {
      return decide('awaiting-information', adminUserId, offerId, expectedCycleId)
    },
    async resolveUrgentAssignmentTarget(adminUserId, offerId) {
      calls.assignmentTargets.push({ adminUserId, offerId })
      return structuredClone(assignmentTarget)
    },
  }

  const app = createExchangesApp({ ...options, sessionUser, adminExchangeRepository })
  return { ...app, calls }
}
