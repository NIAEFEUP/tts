import { describe, expect, it } from 'bun:test'

import {
  createCreateDirectExchange,
  type DirectExchangeMove,
} from '@/application/use-cases/exchange/create-direct-exchange'
import type {
  FreshEnrollmentCheck,
  VerifyFreshEnrollments,
} from '@/application/use-cases/exchange/enrollment-freshness'
import type { ClassRepository, ClassSlot, ClassWithSlots } from '@/domain/ports/class.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangePeriod, ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { ExchangeRepository, ExchangeRequest, NewDirectExchange } from '@/domain/ports/exchange.repository'
import type { OccurrenceRepository, OccurrenceWithUnit } from '@/domain/ports/occurrence.repository'
import type { UserRepository } from '@/domain/ports/user.repository'

const CREATOR_ID = 'up202012345'
const OTHER_ID = 'up202054321'

const A = { occurrenceId: 1, occurrenceYear: 2025 }
const B = { occurrenceId: 2, occurrenceYear: 2025 }

const slot = (id: number, lessonType: string, dayOfWeek: number): ClassSlot => ({
  id,
  lessonType,
  dayOfWeek,
  startMinute: 600,
  durationMin: 120,
  location: null,
  professors: [],
})

const klass = (id: number, occurrence: typeof A, slots: ClassSlot[]): ClassWithSlots => ({
  id,
  ...occurrence,
  name: `C${id}`,
  vacancies: null,
  filteredTeachers: [],
  slots,
})

// Each class meets on its own day unless a test says otherwise.
const CLASSES = [
  klass(11, A, [slot(1, 'TP', 1)]),
  klass(12, A, [slot(2, 'TP', 2)]),
  klass(21, B, [slot(3, 'TP', 3)]),
  klass(22, B, [slot(4, 'TP', 4)]),
]

const ENROLLED: Record<string, number[]> = { [CREATOR_ID]: [11, 21], [OTHER_ID]: [12, 22] }

const period = (occurrence: typeof A, open: boolean): ExchangePeriod => ({
  id: `p-${occurrence.occurrenceId}`,
  ...occurrence,
  startsAt: new Date(open ? '2000-01-01T00:00:00Z' : '1990-01-01T00:00:00Z'),
  endsAt: new Date(open ? '2100-01-01T00:00:00Z' : '1991-01-01T00:00:00Z'),
})

const fail = async (): Promise<never> => {
  throw new Error('should not be called')
}

function setup({
  classes = CLASSES,
  periods = [period(A, true), period(B, true)],
  enrolled = ENROLLED,
  knownUsers = [CREATOR_ID, OTHER_ID],
  verifyFreshEnrollments = async () => ({ kind: 'ok' as const }),
}: {
  classes?: ClassWithSlots[]
  periods?: ExchangePeriod[]
  enrolled?: Record<string, number[]>
  knownUsers?: string[]
  verifyFreshEnrollments?: VerifyFreshEnrollments
} = {}) {
  const writes: NewDirectExchange[] = []
  const freshnessChecks: Array<readonly FreshEnrollmentCheck[]> = []

  const exchanges: ExchangeRepository = {
    findForUser: fail,
    findMarketplace: fail,
    findRelated: fail,
    verifyCycleParticipant: fail,
    resolveVerificationTarget: fail,
    findById: fail,
    createOffer: fail,
    createDirectExchange: async (input) => {
      writes.push(input)
      return { kind: 'created', offer: { id: 'offer-1' } as ExchangeRequest }
    },
    materialiseCycle: fail,
    cancelOffer: fail,
    acceptCycle: fail,
    withdrawClaim: fail,
    updateMessage: fail,
    revalidateCycle: fail,
  }
  const enrollments: EnrollmentRepository = {
    findByUserId: async () => [],
    sharesOccurrence: fail,
    isEnrolledInOccurrence: fail,
    isEnrolledInClass: async (userId, classId) => (enrolled[userId] ?? []).includes(classId),
    findClassIdsByUserId: fail,
    getSyncState: fail,
    refreshForUser: fail,
    replaceForUser: fail,
    fillForUserIfEmpty: fail,
  }
  const occurrences: OccurrenceRepository = {
    findByCourseUnit: fail,
    findByCourse: fail,
    findById: async (id, year) =>
      [A, B].some((o) => o.occurrenceId === id && o.occurrenceYear === year)
        ? ({ id, year } as OccurrenceWithUnit)
        : null,
    findHashesByIds: fail,
    countForTerm: fail,
  }
  const periodRepository: ExchangePeriodsRepository = {
    findById: fail,
    findByOccurrence: async (id, year) => periods.filter((p) => p.occurrenceId === id && p.occurrenceYear === year),
    findByCourse: fail,
    create: fail,
    update: fail,
    delete: fail,
    createForCourse: fail,
  }
  const classRepository: ClassRepository = {
    findById: async (id) => classes.find((c) => c.id === id) ?? null,
    findByOccurrence: fail,
    findStudentsByClassId: fail,
    findStudentsByOccurrence: fail,
  }
  const users: UserRepository = {
    upsertFromClaims: fail,
    findById: async (id) => (knownUsers.includes(id) ? { id, name: id, email: null, role: 'USER' } : null),
  }

  return {
    writes,
    freshnessChecks,
    createDirectExchange: createCreateDirectExchange({
      exchanges,
      enrollments,
      occurrences,
      periods: periodRepository,
      classes: classRepository,
      users,
      verifyFreshEnrollments: async (checks) => {
        freshnessChecks.push(checks)
        return verifyFreshEnrollments(checks)
      },
    }),
  }
}

const mine = (o: typeof A, from: number, to: number): DirectExchangeMove => ({ ...o, fromClassId: from, toClassId: to })
const theirs = (o: typeof A, from: number, to: number): DirectExchangeMove => ({
  userId: OTHER_ID,
  ...mine(o, from, to),
})

describe('create direct exchange use case', () => {
  it('writes every move with the session user filled in and the creator moves first', async () => {
    const { createDirectExchange, writes } = setup()

    const result = await createDirectExchange({
      creatorId: CREATOR_ID,
      items: [theirs(A, 12, 11), mine(A, 11, 12), theirs(B, 22, 21), mine(B, 21, 22)],
      replace: true,
    })

    expect(result.kind).toBe('ok')
    expect(writes).toEqual([
      {
        creatorId: CREATOR_ID,
        targetUserId: OTHER_ID,
        replace: true,
        items: [
          { userId: CREATOR_ID, ...A, fromClassId: 11, toClassId: 12 },
          { userId: CREATOR_ID, ...B, fromClassId: 21, toClassId: 22 },
          { userId: OTHER_ID, ...A, fromClassId: 12, toClassId: 11 },
          { userId: OTHER_ID, ...B, fromClassId: 22, toClassId: 21 },
        ],
      },
    ])
  })

  it('checks every participant outgoing class in Sigarra before writing', async () => {
    const { createDirectExchange, freshnessChecks } = setup()

    await createDirectExchange({
      creatorId: CREATOR_ID,
      items: [mine(A, 11, 12), theirs(A, 12, 11), mine(B, 21, 22), theirs(B, 22, 21)],
      replace: false,
    })

    expect(freshnessChecks).toEqual([
      [
        { userId: CREATOR_ID, classIds: [11] },
        { userId: OTHER_ID, classIds: [12] },
        { userId: CREATOR_ID, classIds: [21] },
        { userId: OTHER_ID, classIds: [22] },
      ],
    ])
  })

  const freshnessFailures = [
    {
      kind: 'exchange-enrollment-stale' as const,
      userId: OTHER_ID,
      classId: 12,
      stale: [{ userId: OTHER_ID, classId: 12 }],
    },
    { kind: 'sigarra-unavailable' as const, userId: CREATOR_ID },
    {
      kind: 'schedule-classes-not-found' as const,
      userId: OTHER_ID,
      missing: [{ occurrenceId: 999999, occurrenceYear: 2025, className: 'C99' }],
    },
  ]

  for (const failure of freshnessFailures) {
    it(`rejects creation with ${failure.kind} and writes nothing`, async () => {
      const { createDirectExchange, writes } = setup({ verifyFreshEnrollments: async () => failure })

      const result = await createDirectExchange({
        creatorId: CREATOR_ID,
        items: [mine(A, 11, 12), theirs(A, 12, 11)],
        replace: false,
      })

      expect(result).toEqual(failure)
      expect(writes).toEqual([])
    })
  }

  it('names the occurrence whose period is closed and writes nothing', async () => {
    const { createDirectExchange, writes } = setup({ periods: [period(A, true), period(B, false)] })

    const result = await createDirectExchange({
      creatorId: CREATOR_ID,
      items: [mine(A, 11, 12), theirs(A, 12, 11), mine(B, 21, 22), theirs(B, 22, 21)],
      replace: false,
    })

    expect(result).toEqual({ kind: 'exchange-period-closed', ...B })
    expect(writes).toEqual([])
  })

  it('names the participant and class when a student does not hold what they give up', async () => {
    const { createDirectExchange, writes } = setup({ enrolled: { ...ENROLLED, [OTHER_ID]: [] } })

    const result = await createDirectExchange({
      creatorId: CREATOR_ID,
      items: [mine(A, 11, 12), theirs(A, 12, 11)],
      replace: false,
    })

    expect(result).toEqual({ kind: 'not-enrolled', userId: OTHER_ID, classId: 12 })
    expect(writes).toEqual([])
  })

  it('reports an unknown other student', async () => {
    const { createDirectExchange } = setup({ knownUsers: [CREATOR_ID] })

    const result = await createDirectExchange({
      creatorId: CREATOR_ID,
      items: [mine(A, 11, 12), theirs(A, 12, 11)],
      replace: false,
    })

    expect(result).toEqual({ kind: 'participant-not-found', userId: OTHER_ID })
  })

  it('rejects a swap whose two joined classes clash with each other', async () => {
    // The creator would join 12 and 22, which now meet at the same time.
    const classes = CLASSES.map((c) => (c.id === 22 ? klass(22, B, [slot(4, 'PL', 2)]) : c))
    const { createDirectExchange, writes } = setup({ classes })

    const result = await createDirectExchange({
      creatorId: CREATOR_ID,
      items: [mine(A, 11, 12), theirs(A, 12, 11), mine(B, 21, 22), theirs(B, 22, 21)],
      replace: false,
    })

    expect(result).toEqual({ kind: 'classes-overlap', userId: CREATOR_ID })
    expect(writes).toEqual([])
  })

  it('does not count an optional lesson (O) as a clash', async () => {
    const classes = CLASSES.map((c) => (c.id === 22 ? klass(22, B, [slot(4, 'O', 2)]) : c))
    const { createDirectExchange } = setup({ classes })

    const result = await createDirectExchange({
      creatorId: CREATOR_ID,
      items: [mine(A, 11, 12), theirs(A, 12, 11), mine(B, 21, 22), theirs(B, 22, 21)],
      replace: false,
    })

    expect(result.kind).toBe('ok')
  })

  it('rejects a self-swap before any write', async () => {
    const { createDirectExchange, writes } = setup()

    const result = await createDirectExchange({
      creatorId: CREATOR_ID,
      items: [mine(A, 11, 11), theirs(A, 12, 12)],
      replace: false,
    })

    expect(result).toEqual({ kind: 'invalid-class' })
    expect(writes).toEqual([])
  })
})
