import { describe, expect, it } from 'bun:test'

import { createAcceptAdminExchange } from '@/application/use-cases/exchange/accept-admin-exchange'
import type {
  FreshEnrollmentCheck,
  VerifyFreshEnrollments,
} from '@/application/use-cases/exchange/enrollment-freshness'
import type {
  AdminExchangeDecision,
  AdminExchangeDecisionTarget,
  AdminExchangeRepository,
} from '@/domain/ports/admin-exchange.repository'
import type { ExchangeCycle } from '@/domain/ports/exchange.repository'

const ADMIN_ID = 'admin-1'
const OFFER_ID = 'offer-1'
const CREATOR_ID = 'up202000001'
const TARGET_ID = 'up202000002'
const CYCLE_ID = 'cycle-1'

const ITEMS = [
  {
    userId: CREATOR_ID,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    fromClassId: 501,
    toClassId: 504,
  },
  {
    userId: TARGET_ID,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    fromClassId: 504,
    toClassId: 501,
  },
]

const CYCLE: ExchangeCycle = {
  id: CYCLE_ID,
  status: 'PENDING',
  adminState: 'TREATED',
  origin: 'MARKETPLACE',
  lastValidatedAt: null,
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  updatedAt: new Date('2026-12-01T10:00:00.000Z'),
  items: [],
}

function createDeps({
  target = { kind: 'ok', cycleId: CYCLE_ID, items: ITEMS } as AdminExchangeDecisionTarget,
  acceptForAdmin = async () => ({ kind: 'ok', cycle: CYCLE }) as AdminExchangeDecision,
  verifyFreshEnrollments = async () => ({ kind: 'ok' as const }),
}: {
  target?: AdminExchangeDecisionTarget
  acceptForAdmin?: AdminExchangeRepository['acceptForAdmin']
  verifyFreshEnrollments?: VerifyFreshEnrollments
} = {}) {
  const acceptCalls: Array<{ adminUserId: string; offerId: string; expectedCycleId?: string }> = []
  const freshnessChecks: Array<readonly FreshEnrollmentCheck[]> = []

  const adminExchanges: Pick<AdminExchangeRepository, 'resolveDecisionTarget' | 'acceptForAdmin'> = {
    resolveDecisionTarget: async () => target,
    acceptForAdmin: async (adminUserId, offerId, expectedCycleId) => {
      acceptCalls.push({ adminUserId, offerId, expectedCycleId })
      return acceptForAdmin(adminUserId, offerId, expectedCycleId)
    },
  }

  return {
    acceptCalls,
    freshnessChecks,
    acceptAdminExchange: createAcceptAdminExchange({
      adminExchanges,
      verifyFreshEnrollments: async (checks) => {
        freshnessChecks.push(checks)
        return verifyFreshEnrollments(checks)
      },
    }),
  }
}

describe('accept admin exchange use case', () => {
  it('checks every move in Sigarra before approving', async () => {
    const { acceptAdminExchange, acceptCalls, freshnessChecks } = createDeps()

    const result = await acceptAdminExchange(ADMIN_ID, OFFER_ID, CYCLE_ID)

    expect(result).toEqual({ kind: 'ok', cycle: CYCLE })
    expect(freshnessChecks).toEqual([
      [
        { userId: CREATOR_ID, classIds: [501] },
        { userId: TARGET_ID, classIds: [504] },
      ],
    ])
    expect(acceptCalls).toEqual([{ adminUserId: ADMIN_ID, offerId: OFFER_ID, expectedCycleId: CYCLE_ID }])
  })

  it('uses the resolved cycle id when the caller did not name one', async () => {
    const { acceptAdminExchange, acceptCalls } = createDeps()

    await acceptAdminExchange(ADMIN_ID, OFFER_ID)

    expect(acceptCalls).toEqual([{ adminUserId: ADMIN_ID, offerId: OFFER_ID, expectedCycleId: CYCLE_ID }])
  })

  it('returns target failures without reading Sigarra or approving', async () => {
    const failures: Exclude<AdminExchangeDecisionTarget, { kind: 'ok' }>[] = [
      { kind: 'not-found' },
      { kind: 'forbidden' },
      { kind: 'no-pending-cycle' },
      { kind: 'not-decidable' },
    ]

    for (const target of failures) {
      const { acceptAdminExchange, acceptCalls, freshnessChecks } = createDeps({ target })

      expect(await acceptAdminExchange(ADMIN_ID, OFFER_ID, CYCLE_ID)).toEqual(target)
      expect(freshnessChecks).toEqual([])
      expect(acceptCalls).toEqual([])
    }
  })

  it('returns cycle-changed before reading Sigarra when the named cycle differs', async () => {
    const { acceptAdminExchange, acceptCalls, freshnessChecks } = createDeps()

    expect(await acceptAdminExchange(ADMIN_ID, OFFER_ID, 'replaced-cycle')).toEqual({
      kind: 'cycle-changed',
      cycleId: CYCLE_ID,
    })
    expect(freshnessChecks).toEqual([])
    expect(acceptCalls).toEqual([])
  })

  const freshnessFailures = [
    {
      kind: 'exchange-enrollment-stale' as const,
      userId: CREATOR_ID,
      classId: 501,
      stale: [{ userId: CREATOR_ID, classId: 501 }],
    },
    { kind: 'sigarra-unavailable' as const, userId: TARGET_ID },
    {
      kind: 'schedule-classes-not-found' as const,
      userId: CREATOR_ID,
      missing: [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
    },
  ]

  for (const failure of freshnessFailures) {
    it(`rejects approval with ${failure.kind} without approving`, async () => {
      const { acceptAdminExchange, acceptCalls, freshnessChecks } = createDeps({
        verifyFreshEnrollments: async () => failure,
      })

      expect(await acceptAdminExchange(ADMIN_ID, OFFER_ID, CYCLE_ID)).toEqual(failure)
      expect(freshnessChecks).toHaveLength(1)
      expect(acceptCalls).toEqual([])
    })
  }
})
