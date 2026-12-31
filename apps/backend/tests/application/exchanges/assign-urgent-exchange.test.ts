import { describe, expect, it } from 'bun:test'

import { createAssignUrgentExchange } from '@/application/use-cases/exchange/assign-urgent-exchange'
import type {
  AdminExchangeRepository,
  AdminUrgentAssignmentFailure,
  AdminUrgentAssignmentTarget,
} from '@/domain/ports/admin-exchange.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type {
  ExchangeCycle,
  ExchangeRepository,
  ExchangeRequest,
  MaterialiseCycleRequest,
} from '@/domain/ports/exchange.repository'
import type { UserRepository } from '@/domain/ports/user.repository'

const ADMIN_ID = 'admin-1'
const CREATOR_ID = 'up202000001'
const PARTICIPANT_ID = 'up202000002'
const NOW = new Date('2026-12-21T10:00:00.000Z')

const fail = async (): Promise<never> => {
  throw new Error('repository method should not be called')
}

function makeOffer(): ExchangeRequest {
  return {
    id: 'offer-1',
    creatorId: CREATOR_ID,
    targetUserId: null,
    type: 'URGENT',
    status: 'OPEN',
    message: 'Overlapping lab',
    occurrenceId: 587177,
    occurrenceYear: 2025,
    fromClassId: 501,
    toClassId: 502,
    createdAt: NOW,
    updatedAt: NOW,
    cycle: null,
  }
}

function makeCycle(): ExchangeCycle {
  return {
    id: 'cycle-1',
    status: 'PENDING',
    adminState: 'UNTREATED',
    origin: 'URGENT',
    lastValidatedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    items: [],
  }
}

function createDeps({
  target = { kind: 'ok' } as AdminUrgentAssignmentTarget,
  enrolledUserIds = [CREATOR_ID, PARTICIPANT_ID],
}: {
  target?: AdminUrgentAssignmentTarget
  enrolledUserIds?: string[]
} = {}) {
  const calls: MaterialiseCycleRequest[] = []

  const adminExchanges: Pick<AdminExchangeRepository, 'resolveUrgentAssignmentTarget'> = {
    resolveUrgentAssignmentTarget: async () => target,
  }
  const exchanges: ExchangeRepository = {
    findForUser: fail,
    findMarketplace: fail,
    findRelated: fail,
    verifyCycleParticipant: fail,
    resolveVerificationTarget: fail,
    findById: async () => makeOffer(),
    createOffer: fail,
    createDirectExchange: fail,
    materialiseCycle: async (input) => {
      calls.push(input)
      return { kind: 'created', cycle: makeCycle() }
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
    findById: async (id) =>
      id === PARTICIPANT_ID ? { id, name: 'Assigned Student', email: null, role: 'USER' } : null,
  }

  return {
    calls,
    assign: createAssignUrgentExchange({
      adminExchanges,
      exchanges,
      enrollments,
      users,
      verifyFreshEnrollments: async () => ({ kind: 'ok' }),
    }),
  }
}

describe('assign urgent exchange use case', () => {
  it('delegates assignment to materialiseCycle with the URGENT origin', async () => {
    const { calls, assign } = createDeps()

    const result = await assign(ADMIN_ID, 'offer-1', PARTICIPANT_ID)

    expect(result).toMatchObject({ kind: 'ok', cycle: { origin: 'URGENT' } })
    expect(calls).toEqual([
      { offerId: 'offer-1', secondParticipantId: PARTICIPANT_ID, origin: 'URGENT', adminUserId: ADMIN_ID },
    ])
  })

  it('does not materialise anything when the admin target is refused', async () => {
    const failures: AdminUrgentAssignmentFailure[] = [
      { kind: 'not-found' },
      { kind: 'forbidden' },
      { kind: 'not-urgent', offerType: 'MARKETPLACE' },
      { kind: 'already-materialised' },
      { kind: 'not-open', status: 'CANCELLED' },
    ]

    for (const failure of failures) {
      const { calls, assign } = createDeps({ target: failure })

      expect(await assign(ADMIN_ID, 'offer-1', PARTICIPANT_ID)).toEqual(failure)
      expect(calls).toEqual([])
    }
  })
})
