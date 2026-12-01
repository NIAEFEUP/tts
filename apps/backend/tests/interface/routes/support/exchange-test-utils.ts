import type { AuthUser } from '@/core/auth/user'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangePeriod } from '@/domain/ports/exchange-period.repository'
import type { ExchangeRepository, ExchangeRequest, NewExchangeOffer } from '@/domain/ports/exchange.repository'
import { createApp } from '@/main'

import { TEST_USER, createFakeSessions, createFakeUsers } from './auth-test-utils'
import { OCCURRENCES, createFakeExchangePeriodsRepository, createFakeOccurrenceRepository } from './catalog-test-utils'
import { createRequester } from './http-test-utils'

// Shared harness for the `/v1/exchanges` write/detail route tests. Like the
// other feature harnesses it drives the real app through `app.handle(request)`
// with in-memory repositories, so tests assert HTTP behaviour without a
// database.

/** Classes the fake write validates against — two classes of occurrence 587177/2025. */
export const FROM_CLASS_ID = 501
export const TO_CLASS_ID = 504

const CLASS_OCCURRENCES: Record<number, { occurrenceId: number; occurrenceYear: number }> = {
  [FROM_CLASS_ID]: { occurrenceId: 587177, occurrenceYear: 2025 },
  [TO_CLASS_ID]: { occurrenceId: 587177, occurrenceYear: 2025 },
}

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

export type ExchangesAppOptions = {
  sessionUser?: AuthUser
  offers?: ExchangeRequest[]
  exchangePeriods?: ExchangePeriod[]
  /** Class ids enrolled per user; defaults to the test user's `fromClass`. */
  enrolledClassIds?: Record<string, number[]>
}

export function createExchangesApp({
  sessionUser = TEST_USER,
  offers = [],
  exchangePeriods = OPEN_PERIODS,
  enrolledClassIds = { [TEST_USER.id]: [FROM_CLASS_ID] },
}: ExchangesAppOptions = {}) {
  const store = new Map(offers.map((offer) => [offer.id, structuredClone(offer)]))
  let nextId = store.size + 1

  const exchangeRepository: ExchangeRepository = {
    async findForUser(userId) {
      const data = [...store.values()].filter((offer) => offer.creatorId === userId || offer.targetUserId === userId)
      return { current: 1, hasNext: false, hasPrevious: false, data }
    },
    async findMarketplace(filters) {
      return { current: filters.page, hasNext: false, hasPrevious: filters.page > 1, data: [] }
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
    // Only the write: the use case already rejects a non-OPEN or claimed offer
    // before calling this. Flips the offer to MATCHED and attaches a PENDING
    // cycle with the creator's move and its reverse.
    async materialiseCycle(input) {
      const offer = store.get(input.offerId)
      if (!offer) return { kind: 'offer-not-found' }

      const now = new Date('2026-11-30T10:00:00.000Z')
      const move = { occurrenceId: offer.occurrenceId, occurrenceYear: offer.occurrenceYear }
      offer.status = 'MATCHED'
      offer.targetUserId = input.secondParticipantId
      offer.cycle = {
        id: `cycle-${offer.id}`,
        status: 'PENDING',
        adminState: 'UNTREATED',
        origin: input.origin,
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
          },
          {
            ...move,
            userId: input.secondParticipantId,
            fromClassId: offer.toClassId,
            toClassId: offer.fromClassId,
            status: 'PENDING',
            acceptedAt: null,
          },
        ],
      }
      return { kind: 'created', cycle: offer.cycle }
    },
  }

  const enrollmentRepository: EnrollmentRepository = {
    findByUserId: async () => [],
    sharesOccurrence: async () => false,
    isEnrolledInOccurrence: async () => false,
    isEnrolledInClass: async (userId, classId) => (enrolledClassIds[userId] ?? []).includes(classId),
  }

  const app = createApp({
    repositories: {
      exchangeRepository,
      enrollmentRepository,
      occurrenceRepository: createFakeOccurrenceRepository(),
      exchangePeriodsRepository: createFakeExchangePeriodsRepository({ exchangePeriods }),
      sessionRepository: createFakeSessions(sessionUser),
      userRepository: createFakeUsers(sessionUser),
    },
  })

  return { app, store, ...createRequester(app) }
}
