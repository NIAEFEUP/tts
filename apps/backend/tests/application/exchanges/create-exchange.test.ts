import { describe, expect, it } from 'bun:test'

import {
  createCreateExchange,
  type CreateExchangeInput,
  type CreateExchangeMove,
} from '@/application/use-cases/exchange/create-exchange'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangeRepository, ExchangeRequest, NewExchangeOffer } from '@/domain/ports/exchange.repository'
import type { ExchangePeriod, ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { OccurrenceRepository, OccurrenceWithUnit } from '@/domain/ports/occurrence.repository'
import type {
  FreshEnrollmentCheck,
  VerifyFreshEnrollments,
} from '@/application/use-cases/exchange/enrollment-freshness'

const CREATOR_ID = 'up202012345'

const OCCURRENCE: OccurrenceWithUnit = {
  id: 587177,
  courseUnitId: 42,
  courseId: 22841,
  year: 2025,
  semester: 1,
  ects: 6,
  url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587177',
  hash: 'hash-bd-2025',
  acronym: 'BD',
  name: 'Bases de Dados',
  courseUnitYear: 2,
}

const OPEN_PERIOD: ExchangePeriod = {
  id: 'period-open',
  occurrenceId: OCCURRENCE.id,
  occurrenceYear: OCCURRENCE.year,
  startsAt: new Date('2000-01-01T00:00:00.000Z'),
  endsAt: new Date('2100-01-01T00:00:00.000Z'),
}

const CLOSED_PERIOD: ExchangePeriod = {
  id: 'period-closed',
  occurrenceId: OCCURRENCE.id,
  occurrenceYear: OCCURRENCE.year,
  startsAt: new Date('1990-01-01T00:00:00.000Z'),
  endsAt: new Date('1991-01-01T00:00:00.000Z'),
}

const fail = async (): Promise<never> => {
  throw new Error('repository should not be called')
}

function makeInput(
  overrides: Partial<Omit<CreateExchangeInput, 'move'>> & { move?: Partial<CreateExchangeMove> } = {},
): CreateExchangeInput {
  return {
    creatorId: CREATOR_ID,
    type: 'MARKETPLACE',
    message: null,
    replace: false,
    ...overrides,
    move: {
      occurrenceId: OCCURRENCE.id,
      occurrenceYear: OCCURRENCE.year,
      fromClassId: 501,
      toClassId: 502,
      ...overrides.move,
    },
  }
}

function createDeps({
  occurrence = OCCURRENCE,
  periods = [OPEN_PERIOD],
  enrolledInClass = true,
  verifyFreshEnrollments = async () => ({ kind: 'ok' as const }),
  createOffer = async () => {
    throw new Error('createOffer should not be called')
  },
}: {
  occurrence?: OccurrenceWithUnit | null
  periods?: ExchangePeriod[]
  enrolledInClass?: boolean
  verifyFreshEnrollments?: VerifyFreshEnrollments
  createOffer?: ExchangeRepository['createOffer']
} = {}) {
  const writes: NewExchangeOffer[] = []
  const freshnessChecks: Array<readonly FreshEnrollmentCheck[]> = []

  const exchanges: ExchangeRepository = {
    findForUser: fail,
    findMarketplace: fail,
    findRelated: fail,
    verifyCycleParticipant: fail,
    resolveVerificationTarget: fail,
    findById: fail,
    createOffer: async (input) => {
      writes.push(input)
      return createOffer(input)
    },
    materialiseCycle: fail,
    createDirectExchange: fail,
    cancelOffer: fail,
    acceptCycle: fail,
    withdrawClaim: fail,
    updateMessage: fail,
    revalidateCycle: fail,
  }

  const enrollments: EnrollmentRepository = {
    findByUserId: fail,
    sharesOccurrence: fail,
    isEnrolledInOccurrence: fail,
    isEnrolledInClass: async () => enrolledInClass,
    findClassIdsByUserId: fail,
    replaceForUser: fail,
    getSyncState: fail,
    refreshForUser: fail,
    fillForUserIfEmpty: fail,
  }

  const occurrences: OccurrenceRepository = {
    findByCourseUnit: fail,
    findByCourse: fail,
    findById: async () => occurrence,
    findHashesByIds: fail,
    countForTerm: fail,
  }

  const periodRepository: ExchangePeriodsRepository = {
    findById: fail,
    findByOccurrence: async () => periods,
    findByCourse: fail,
    create: fail,
    update: fail,
    delete: fail,
    createForCourse: fail,
  }

  return {
    writes,
    freshnessChecks,
    createExchange: createCreateExchange({
      exchanges,
      enrollments,
      occurrences,
      periods: periodRepository,
      verifyFreshEnrollments: async (checks) => {
        freshnessChecks.push(checks)
        return verifyFreshEnrollments(checks)
      },
    }),
  }
}

function makeOffer(input: NewExchangeOffer): ExchangeRequest {
  return {
    id: 'offer-1',
    creatorId: input.creatorId,
    targetUserId: null,
    type: input.type,
    status: 'OPEN',
    message: input.message,
    occurrenceId: input.occurrenceId,
    occurrenceYear: input.occurrenceYear,
    fromClassId: input.fromClassId,
    toClassId: input.toClassId,
    createdAt: new Date('2026-11-29T10:00:00.000Z'),
    updatedAt: new Date('2026-11-29T10:00:00.000Z'),
    cycle: null,
  }
}

describe('create exchange use case', () => {
  it('rejects a direct exchange without touching any repository', async () => {
    const { createExchange, writes } = createDeps()

    const result = await createExchange(makeInput({ type: 'DIRECT' }))

    expect(result).toEqual({ kind: 'type-not-supported' })
    expect(writes).toEqual([])
  })

  it('rejects a move whose userId is not the session user', async () => {
    const { createExchange, writes } = createDeps()

    const result = await createExchange(makeInput({ move: { userId: 'up202099999' } }))

    expect(result).toEqual({ kind: 'foreign-user' })
    expect(writes).toEqual([])
  })

  it('accepts a move whose userId is the session user', async () => {
    const { createExchange, writes } = createDeps({
      createOffer: async (input) => ({ kind: 'created', offer: makeOffer(input) }),
    })

    await createExchange(makeInput({ move: { userId: CREATOR_ID } }))

    expect(writes).toHaveLength(1)
  })

  it('rejects a move that leaves and joins the same class', async () => {
    const { createExchange, writes } = createDeps()

    const result = await createExchange(makeInput({ move: { toClassId: 501 } }))

    expect(result).toEqual({ kind: 'invalid-class' })
    expect(writes).toEqual([])
  })

  it('rejects an occurrence that does not exist', async () => {
    const { createExchange, writes } = createDeps({ occurrence: null })

    const result = await createExchange(makeInput())

    expect(result).toEqual({ kind: 'occurrence-not-found' })
    expect(writes).toEqual([])
  })

  it('rejects a closed exchange period', async () => {
    const { createExchange, writes } = createDeps({ periods: [CLOSED_PERIOD] })

    const result = await createExchange(makeInput())

    expect(result).toEqual({ kind: 'exchange-period-closed' })
    expect(writes).toEqual([])
  })

  it('rejects a creator not enrolled in the class they propose to leave', async () => {
    const { createExchange, writes } = createDeps({ enrolledInClass: false })

    const result = await createExchange(makeInput())

    expect(result).toEqual({ kind: 'not-enrolled' })
    expect(writes).toEqual([])
  })

  it('checks the creator class in Sigarra before writing', async () => {
    const { createExchange, freshnessChecks } = createDeps({
      createOffer: async (input) => ({ kind: 'created', offer: makeOffer(input) }),
    })

    await createExchange(makeInput())

    expect(freshnessChecks).toEqual([[{ userId: CREATOR_ID, classIds: [501] }]])
  })

  const freshnessFailures = [
    {
      kind: 'exchange-enrollment-stale' as const,
      userId: CREATOR_ID,
      classId: 501,
      stale: [{ userId: CREATOR_ID, classId: 501 }],
    },
    { kind: 'sigarra-unavailable' as const, userId: CREATOR_ID },
    {
      kind: 'schedule-classes-not-found' as const,
      userId: CREATOR_ID,
      missing: [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
    },
  ]

  for (const failure of freshnessFailures) {
    it(`rejects creation with ${failure.kind} and writes nothing`, async () => {
      const { createExchange, writes } = createDeps({ verifyFreshEnrollments: async () => failure })

      const result = await createExchange(makeInput())

      expect(result).toEqual(failure)
      expect(writes).toEqual([])
    })
  }

  it('creates a marketplace offer with the move flat on it', async () => {
    const { createExchange, writes } = createDeps({
      createOffer: async (input) => ({ kind: 'created', offer: makeOffer(input) }),
    })

    const result = await createExchange(makeInput())

    const expected: NewExchangeOffer = {
      creatorId: CREATOR_ID,
      type: 'MARKETPLACE',
      message: null,
      occurrenceId: OCCURRENCE.id,
      occurrenceYear: OCCURRENCE.year,
      fromClassId: 501,
      toClassId: 502,
      replace: false,
    }
    expect(writes).toEqual([expected])
    expect(result).toEqual({ kind: 'ok', offer: makeOffer(expected) })
  })

  it('creates an urgent offer with its justification and the replace flag', async () => {
    const { createExchange, writes } = createDeps({
      createOffer: async (input) => ({ kind: 'created', offer: makeOffer(input) }),
    })

    const result = await createExchange(
      makeInput({ type: 'URGENT', message: 'Overlapping mandatory lab', replace: true }),
    )

    expect(writes).toEqual([
      {
        creatorId: CREATOR_ID,
        type: 'URGENT',
        message: 'Overlapping mandatory lab',
        occurrenceId: OCCURRENCE.id,
        occurrenceYear: OCCURRENCE.year,
        fromClassId: 501,
        toClassId: 502,
        replace: true,
      },
    ])
    expect(result.kind).toBe('ok')
  })

  it('maps a duplicate found by the repository write to duplicate', async () => {
    const { createExchange } = createDeps({ createOffer: async () => ({ kind: 'duplicate' }) })

    const result = await createExchange(makeInput())

    expect(result).toEqual({ kind: 'duplicate' })
  })

  it('maps a class pair outside the occurrence to invalid-class', async () => {
    const { createExchange } = createDeps({ createOffer: async () => ({ kind: 'invalid-class' }) })

    const result = await createExchange(makeInput())

    expect(result).toEqual({ kind: 'invalid-class' })
  })
})
