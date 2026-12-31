import { describe, expect, it } from 'bun:test'

import type {
  FreshEnrollmentCheck,
  VerifyFreshEnrollments,
} from '@/application/use-cases/exchange/enrollment-freshness'
import { createMaterialiseCycle } from '@/application/use-cases/exchange/materialise-cycle'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type {
  ExchangeCycle,
  ExchangeRepository,
  ExchangeRequest,
  MaterialiseCycleRequest,
} from '@/domain/ports/exchange.repository'
import type { UserRepository } from '@/domain/ports/user.repository'

const CREATOR_ID = 'up202000001'
const SECOND_ID = 'up202000002'
const OCCURRENCE_ID = 587177
const OCCURRENCE_YEAR = 2025
const FROM_CLASS_ID = 501
const TO_CLASS_ID = 502

const NOW = new Date('2026-11-29T10:00:00.000Z')

const fail = async (): Promise<never> => {
  throw new Error('repository method should not be called')
}

function makeOffer(overrides: Partial<ExchangeRequest> = {}): ExchangeRequest {
  return {
    id: 'offer-1',
    creatorId: CREATOR_ID,
    targetUserId: null,
    type: 'MARKETPLACE',
    status: 'OPEN',
    message: null,
    occurrenceId: OCCURRENCE_ID,
    occurrenceYear: OCCURRENCE_YEAR,
    fromClassId: FROM_CLASS_ID,
    toClassId: TO_CLASS_ID,
    createdAt: NOW,
    updatedAt: NOW,
    cycle: null,
    ...overrides,
  }
}

function makeCycle(overrides: Partial<ExchangeCycle> = {}): ExchangeCycle {
  return {
    id: 'cycle-1',
    status: 'PENDING',
    adminState: 'UNTREATED',
    origin: 'MARKETPLACE',
    lastValidatedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    items: [],
    ...overrides,
  }
}

const INPUT: MaterialiseCycleRequest = {
  offerId: 'offer-1',
  secondParticipantId: SECOND_ID,
  origin: 'MARKETPLACE',
}

function createDeps({
  offer = makeOffer(),
  materialise,
  enrolledUserIds = [CREATOR_ID, SECOND_ID],
  participantExists = true,
  verifyFreshEnrollments = async () => ({ kind: 'ok' as const }),
}: {
  offer?: ExchangeRequest | null
  materialise?: ExchangeRepository['materialiseCycle']
  enrolledUserIds?: string[]
  participantExists?: boolean
  verifyFreshEnrollments?: VerifyFreshEnrollments
} = {}) {
  const calls: MaterialiseCycleRequest[] = []
  const freshnessChecks: Array<readonly FreshEnrollmentCheck[]> = []

  const exchanges: ExchangeRepository = {
    findForUser: fail,
    findMarketplace: fail,
    findRelated: fail,
    verifyCycleParticipant: fail,
    resolveVerificationTarget: fail,
    findById: async () => offer,
    createOffer: fail,
    createDirectExchange: fail,
    materialiseCycle: async (input) => {
      calls.push(input)
      return materialise ? materialise(input) : { kind: 'created', cycle: makeCycle() }
    },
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
    isEnrolledInClass: async (userId) => enrolledUserIds.includes(userId),
    findClassIdsByUserId: fail,
    replaceForUser: fail,
    getSyncState: fail,
    refreshForUser: fail,
    fillForUserIfEmpty: fail,
  }

  const users: UserRepository = {
    upsertFromClaims: fail,
    findById: async (id) => (participantExists ? { id, name: 'Second Participant', email: null, role: 'USER' } : null),
  }

  return {
    calls,
    freshnessChecks,
    materialiseCycle: createMaterialiseCycle({
      exchanges,
      enrollments,
      users,
      verifyFreshEnrollments: async (checks) => {
        freshnessChecks.push(checks)
        return verifyFreshEnrollments(checks)
      },
    }),
  }
}

describe('materialise exchange cycle use case', () => {
  it('materialises a marketplace offer with the second participant as the target', async () => {
    const { calls, materialiseCycle } = createDeps()

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'ok', cycle: makeCycle() })
    expect(calls).toEqual([
      {
        offerId: 'offer-1',
        secondParticipantId: SECOND_ID,
        origin: 'MARKETPLACE',
      },
    ])
  })

  it('materialises an urgent offer assigned to a student', async () => {
    const { calls, materialiseCycle } = createDeps({
      offer: makeOffer({ type: 'URGENT' }),
      materialise: async () => ({ kind: 'created', cycle: makeCycle({ origin: 'URGENT' }) }),
    })

    const result = await materialiseCycle({ ...INPUT, origin: 'URGENT' })

    expect(result).toEqual({ kind: 'ok', cycle: makeCycle({ origin: 'URGENT' }) })
    expect(calls).toEqual([{ ...INPUT, origin: 'URGENT' }])
  })

  it('checks both participants classes in Sigarra immediately before writing', async () => {
    const { materialiseCycle, freshnessChecks } = createDeps()

    await materialiseCycle(INPUT)

    expect(freshnessChecks).toEqual([
      [
        { userId: CREATOR_ID, classIds: [FROM_CLASS_ID] },
        { userId: SECOND_ID, classIds: [TO_CLASS_ID] },
      ],
    ])
  })

  const freshnessFailures = [
    {
      kind: 'exchange-enrollment-stale' as const,
      userId: CREATOR_ID,
      classId: FROM_CLASS_ID,
      stale: [{ userId: CREATOR_ID, classId: FROM_CLASS_ID }],
    },
    { kind: 'sigarra-unavailable' as const, userId: SECOND_ID },
    {
      kind: 'schedule-classes-not-found' as const,
      userId: CREATOR_ID,
      missing: [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
    },
  ]

  for (const failure of freshnessFailures) {
    it(`rejects materialisation with ${failure.kind} and writes nothing`, async () => {
      const { calls, materialiseCycle } = createDeps({ verifyFreshEnrollments: async () => failure })

      const result = await materialiseCycle(INPUT)

      expect(result).toEqual(failure)
      expect(calls).toEqual([])
    })
  }

  it('rejects a second materialisation of an already matched offer', async () => {
    const { calls, materialiseCycle } = createDeps({
      offer: makeOffer({ status: 'MATCHED', cycle: makeCycle() }),
    })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'already-materialised' })
    expect(calls).toEqual([])
  })

  it('rejects an open offer that already cites a live cycle', async () => {
    const { calls, materialiseCycle } = createDeps({
      offer: makeOffer({ cycle: makeCycle({ status: 'ACCEPTED' }) }),
    })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'already-materialised' })
    expect(calls).toEqual([])
  })

  it('allows a re-claim after the previous cycle was cancelled', async () => {
    const { calls, materialiseCycle } = createDeps({
      offer: makeOffer({ cycle: makeCycle({ status: 'CANCELLED' }) }),
    })

    const result = await materialiseCycle(INPUT)

    expect(result.kind).toBe('ok')
    expect(calls).toHaveLength(1)
  })

  it('rejects an offer that is no longer open', async () => {
    const { calls, materialiseCycle } = createDeps({ offer: makeOffer({ status: 'CANCELLED' }) })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'offer-not-open', status: 'CANCELLED' })
    expect(calls).toEqual([])
  })

  it('rejects an unknown offer', async () => {
    const { calls, materialiseCycle } = createDeps({ offer: null })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'offer-not-found' })
    expect(calls).toEqual([])
  })

  it('rejects a second participant who is the offer creator', async () => {
    const { calls, materialiseCycle } = createDeps()

    const result = await materialiseCycle({ ...INPUT, secondParticipantId: CREATOR_ID })

    expect(result).toEqual({ kind: 'self-participant' })
    expect(calls).toEqual([])
  })

  it('rejects a second participant who does not hold the class they give up', async () => {
    const { calls, materialiseCycle } = createDeps({ enrolledUserIds: [CREATOR_ID] })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'second-participant-not-enrolled' })
    expect(calls).toEqual([])
  })

  it('rejects a claim when the creator no longer holds the class they offer to leave', async () => {
    const { calls, materialiseCycle } = createDeps({ enrolledUserIds: [SECOND_ID] })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'creator-not-enrolled' })
    expect(calls).toEqual([])
  })

  it('answers an unknown second participant before the enrollment check', async () => {
    // The second participant is not enrolled either, so an existence check
    // run after the enrollment check would answer not-enrolled instead.
    const { calls, materialiseCycle } = createDeps({
      enrolledUserIds: [CREATOR_ID],
      participantExists: false,
    })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'second-participant-not-found' })
    expect(calls).toEqual([])
  })

  it('rejects a cycle origin that does not match the offer type', async () => {
    const { calls, materialiseCycle } = createDeps({ offer: makeOffer({ type: 'URGENT' }) })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({ kind: 'origin-mismatch', offerType: 'URGENT' })
    expect(calls).toEqual([])
  })

  it('rejects an offer whose move is not a valid permutation', async () => {
    const { calls, materialiseCycle } = createDeps({
      offer: makeOffer({ fromClassId: FROM_CLASS_ID, toClassId: FROM_CLASS_ID }),
    })

    const result = await materialiseCycle(INPUT)

    expect(result).toEqual({
      kind: 'invalid-permutation',
      violation: { kind: 'self-move', participantId: CREATOR_ID, classId: FROM_CLASS_ID },
    })
    expect(calls).toEqual([])
  })

  it('maps a cycle created by a concurrent claim to already-materialised', async () => {
    const { materialiseCycle } = createDeps({
      materialise: async () => ({ kind: 'cycle-already-exists' }),
    })

    expect(await materialiseCycle(INPUT)).toEqual({ kind: 'already-materialised' })
  })

  it('maps an offer matched between the preflight and the write to already-materialised', async () => {
    const { materialiseCycle } = createDeps({
      materialise: async () => ({ kind: 'offer-not-open', status: 'MATCHED' }),
    })

    expect(await materialiseCycle(INPUT)).toEqual({ kind: 'already-materialised' })
  })

  it('maps a cancelled offer found during the write to offer-not-open', async () => {
    const { materialiseCycle } = createDeps({
      materialise: async () => ({ kind: 'offer-not-open', status: 'CANCELLED' }),
    })

    expect(await materialiseCycle(INPUT)).toEqual({ kind: 'offer-not-open', status: 'CANCELLED' })
  })

  it('maps an offer deleted during the write to offer-not-found', async () => {
    const { materialiseCycle } = createDeps({
      materialise: async () => ({ kind: 'offer-not-found' }),
    })

    expect(await materialiseCycle(INPUT)).toEqual({ kind: 'offer-not-found' })
  })

  it('maps an unknown second participant found during the write', async () => {
    const { materialiseCycle } = createDeps({
      materialise: async () => ({ kind: 'participant-not-found' }),
    })

    expect(await materialiseCycle(INPUT)).toEqual({ kind: 'second-participant-not-found' })
  })
})
