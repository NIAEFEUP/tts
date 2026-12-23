import { describe, expect, it } from 'bun:test'

import { createAcceptExchange } from '@/application/use-cases/exchange/accept-exchange'
import type { VerifyFreshEnrollments } from '@/application/use-cases/exchange/enrollment-freshness'
import type {
  AcceptCycleRequest,
  ExchangeCycle,
  ExchangeRepository,
  ExchangeRequest,
} from '@/domain/ports/exchange.repository'

const CREATOR_ID = 'up202000001'
const CLAIMER_ID = 'up202000002'
const OFFER_ID = 'offer-1'
const CYCLE_ID = 'cycle-1'

const NOW = new Date('2026-11-29T10:00:00.000Z')

const fail = async (): Promise<never> => {
  throw new Error('repository method should not be called')
}

function makeOffer(cycleId = CYCLE_ID): ExchangeRequest {
  return {
    id: OFFER_ID,
    creatorId: CREATOR_ID,
    targetUserId: CLAIMER_ID,
    type: 'MARKETPLACE',
    status: 'MATCHED',
    message: null,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    fromClassId: 501,
    toClassId: 504,
    createdAt: NOW,
    updatedAt: NOW,
    cycle: {
      id: cycleId,
      status: 'PENDING',
      adminState: 'UNTREATED',
      origin: 'MARKETPLACE',
      lastValidatedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      items: [
        {
          userId: CREATOR_ID,
          occurrenceId: 587177,
          occurrenceYear: 2025,
          fromClassId: 501,
          toClassId: 504,
          status: 'PENDING',
          acceptedAt: null,
          statusReason: null,
        },
        {
          userId: CLAIMER_ID,
          occurrenceId: 587177,
          occurrenceYear: 2025,
          fromClassId: 504,
          toClassId: 501,
          status: 'PENDING',
          acceptedAt: null,
          statusReason: null,
        },
      ],
    },
  }
}

function makeAcceptedCycle(): ExchangeCycle {
  const cycle = makeOffer().cycle!
  return {
    ...cycle,
    items: cycle.items.map((item) => ({ ...item, status: 'ACCEPTED', acceptedAt: NOW })),
  }
}

function createDeps({
  offer = makeOffer(),
  liveCycleId = () => offer.cycle?.id ?? CYCLE_ID,
  verifyFreshEnrollments = async () => ({ kind: 'ok' as const }),
}: {
  offer?: ExchangeRequest
  liveCycleId?: () => string
  verifyFreshEnrollments?: VerifyFreshEnrollments
} = {}) {
  const acceptCalls: AcceptCycleRequest[] = []
  const exchanges: ExchangeRepository = {
    findForUser: fail,
    findMarketplace: fail,
    findRelated: fail,
    verifyCycleParticipant: fail,
    resolveVerificationTarget: fail,
    findById: async () => offer,
    createOffer: fail,
    createDirectExchange: fail,
    materialiseCycle: fail,
    cancelOffer: fail,
    acceptCycle: async (input) => {
      acceptCalls.push(input)
      if (input.cycleId !== undefined && input.cycleId !== liveCycleId()) return { kind: 'claim-changed' }
      return { kind: 'accepted', cycle: makeAcceptedCycle() }
    },
    withdrawClaim: fail,
    updateMessage: fail,
    revalidateCycle: fail,
  }

  return {
    acceptCalls,
    acceptExchange: createAcceptExchange({ exchanges, verifyFreshEnrollments }),
  }
}

describe('accept exchange use case', () => {
  it('passes the verified cycle id to the repository even when the caller omits it', async () => {
    const { acceptExchange, acceptCalls } = createDeps()

    const result = await acceptExchange(OFFER_ID, CREATOR_ID)

    expect(result.kind).toBe('ok')
    expect(acceptCalls).toEqual([{ offerId: OFFER_ID, userId: CREATOR_ID, cycleId: CYCLE_ID }])
  })

  it('rejects a replacement cycle with claim-changed instead of accepting it unchecked', async () => {
    let currentCycleId = CYCLE_ID
    const { acceptExchange } = createDeps({
      liveCycleId: () => currentCycleId,
      verifyFreshEnrollments: async () => {
        // A concurrent withdraw + re-claim replaces the cycle during the check.
        currentCycleId = 'cycle-replacement'
        return { kind: 'ok' }
      },
    })

    expect(await acceptExchange(OFFER_ID, CREATOR_ID)).toEqual({ kind: 'claim-changed' })
  })

  it('keeps the supplied cycle id check before checking Sigarra', async () => {
    const { acceptExchange, acceptCalls } = createDeps({
      verifyFreshEnrollments: async () => {
        throw new Error('Sigarra should not be called')
      },
    })

    expect(await acceptExchange(OFFER_ID, CREATOR_ID, 'replaced-cycle')).toEqual({ kind: 'claim-changed' })
    expect(acceptCalls).toEqual([])
  })

  it('skips Sigarra when the caller has no pending items left', async () => {
    const offer = makeOffer()
    offer.cycle!.items[0]!.status = 'ACCEPTED'
    offer.cycle!.items[0]!.acceptedAt = NOW
    let freshnessCalls = 0
    const { acceptExchange } = createDeps({
      offer,
      verifyFreshEnrollments: async () => {
        freshnessCalls++
        return { kind: 'sigarra-unavailable', userId: CREATOR_ID }
      },
    })

    expect((await acceptExchange(OFFER_ID, CREATOR_ID)).kind).toBe('ok')
    expect(freshnessCalls).toBe(0)
  })

  it.each(['ACCEPTED', 'TREATED'] as const)('skips Sigarra when the cycle is already %s', async (state) => {
    const offer = makeOffer()
    if (state === 'ACCEPTED') offer.cycle!.status = 'ACCEPTED'
    else offer.cycle!.adminState = 'TREATED'
    let freshnessCalls = 0
    const { acceptExchange } = createDeps({
      offer,
      verifyFreshEnrollments: async () => {
        freshnessCalls++
        return { kind: 'sigarra-unavailable', userId: CREATOR_ID }
      },
    })

    expect((await acceptExchange(OFFER_ID, CREATOR_ID)).kind).toBe('ok')
    expect(freshnessCalls).toBe(0)
  })

  it('still checks Sigarra for a pending acceptance', async () => {
    const failure = {
      kind: 'exchange-enrollment-stale' as const,
      userId: CREATOR_ID,
      classId: 501,
      stale: [{ userId: CREATOR_ID, classId: 501 }],
    }
    const { acceptExchange, acceptCalls } = createDeps({ verifyFreshEnrollments: async () => failure })

    expect(await acceptExchange(OFFER_ID, CREATOR_ID)).toEqual(failure)
    expect(acceptCalls).toEqual([])
  })
})
