import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { VerifyFreshEnrollments } from '@/application/use-cases/exchange/enrollment-freshness'
import { createExchangeVerificationToken, createVerifyExchange } from '@/application/use-cases/exchange/verify-exchange'
import type {
  ExchangeRepository,
  ExchangeVerificationCredential,
  ExchangeVerificationTarget,
  VerifyExchangeOutcome,
} from '@/domain/ports/exchange.repository'

const CREATOR_ID = 'up202000001'
const CLAIMER_ID = 'up202000002'
const EXPIRES_AT = new Date('2100-01-01T00:00:00.000Z')
const { token, hash } = createExchangeVerificationToken(CLAIMER_ID, EXPIRES_AT)
const CREDENTIAL: ExchangeVerificationCredential = {
  hash,
  userId: CLAIMER_ID,
  expiresAt: EXPIRES_AT.getTime(),
}
const ITEMS = [
  {
    userId: CREATOR_ID,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    fromClassId: 501,
    toClassId: 504,
  },
  {
    userId: CLAIMER_ID,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    fromClassId: 504,
    toClassId: 501,
  },
]

const fail = async (): Promise<never> => {
  throw new Error('repository method should not be called')
}

function createDeps({
  target = { kind: 'ok', cycleId: 'cycle-1', items: ITEMS } as ExchangeVerificationTarget,
  verifyCycleParticipant = async () => ({ kind: 'verified' }) as VerifyExchangeOutcome,
  verifyFreshEnrollments = async () => ({ kind: 'ok' as const }),
}: {
  target?: ExchangeVerificationTarget
  verifyCycleParticipant?: ExchangeRepository['verifyCycleParticipant']
  verifyFreshEnrollments?: VerifyFreshEnrollments
} = {}) {
  const redeemed: ExchangeVerificationCredential[] = []
  const freshnessChecks: Parameters<VerifyFreshEnrollments>[0][] = []
  const exchanges: ExchangeRepository = {
    findForUser: fail,
    findMarketplace: fail,
    findRelated: fail,
    findById: fail,
    createOffer: fail,
    createDirectExchange: fail,
    materialiseCycle: fail,
    cancelOffer: fail,
    acceptCycle: fail,
    withdrawClaim: fail,
    updateMessage: fail,
    revalidateCycle: fail,
    resolveVerificationTarget: async () => target,
    verifyCycleParticipant: async (credential) => {
      redeemed.push(credential)
      return verifyCycleParticipant(credential)
    },
  }

  return {
    redeemed,
    freshnessChecks,
    verifyExchange: createVerifyExchange({
      exchanges,
      verifyFreshEnrollments: async (checks) => {
        freshnessChecks.push(checks)
        return verifyFreshEnrollments(checks)
      },
    }),
  }
}

describe('verify exchange use case', () => {
  it('checks every cycle move in Sigarra before confirming the link', async () => {
    const { verifyExchange, redeemed, freshnessChecks } = createDeps()

    expect(await verifyExchange(token)).toEqual({ kind: 'verified' })
    expect(freshnessChecks).toEqual([
      [
        { userId: CREATOR_ID, classIds: [501] },
        { userId: CLAIMER_ID, classIds: [504] },
      ],
    ])
    expect(redeemed).toEqual([CREDENTIAL])
    expect(hash).toBe(createHash('sha256').update(token).digest('hex'))
  })

  it('returns a target failure without reading Sigarra or confirming', async () => {
    const failures: Exclude<ExchangeVerificationTarget, { kind: 'ok' }>[] = [
      { kind: 'token-not-found' },
      { kind: 'token-used' },
      { kind: 'cycle-unavailable' },
      { kind: 'token-expired', exchangeId: 'offer-1', cycleId: 'cycle-1' },
    ]

    for (const target of failures) {
      const { verifyExchange, redeemed, freshnessChecks } = createDeps({ target })

      expect(await verifyExchange(token)).toEqual(target)
      expect(freshnessChecks).toEqual([])
      expect(redeemed).toEqual([])
    }
  })

  const freshnessFailures = [
    {
      kind: 'exchange-enrollment-stale' as const,
      userId: CLAIMER_ID,
      classId: 504,
      stale: [{ userId: CLAIMER_ID, classId: 504 }],
    },
    { kind: 'sigarra-unavailable' as const, userId: CREATOR_ID },
    {
      kind: 'schedule-classes-not-found' as const,
      userId: CREATOR_ID,
      missing: [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
    },
  ]

  for (const failure of freshnessFailures) {
    it(`rejects confirmation with ${failure.kind} without confirming the link`, async () => {
      const { verifyExchange, redeemed, freshnessChecks } = createDeps({
        verifyFreshEnrollments: async () => failure,
      })

      expect(await verifyExchange(token)).toEqual(failure)
      expect(freshnessChecks).toHaveLength(1)
      expect(redeemed).toEqual([])
    })
  }

  it('answers token-not-found for a malformed token without touching repositories', async () => {
    const { verifyExchange, redeemed, freshnessChecks } = createDeps()

    expect(await verifyExchange('malformed')).toEqual({ kind: 'token-not-found' })
    expect(freshnessChecks).toEqual([])
    expect(redeemed).toEqual([])
  })
})
