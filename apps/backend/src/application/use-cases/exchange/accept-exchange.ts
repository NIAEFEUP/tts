import type { ExchangeCycle, ExchangeRepository } from '@/domain/ports/exchange.repository'

import type { EnrollmentFreshnessFailure, VerifyFreshEnrollments } from './enrollment-freshness'

export type AcceptExchangeFailure =
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'no-pending-cycle' }
  | { kind: 'claim-changed' }
  | EnrollmentFreshnessFailure

export type AcceptExchangeResult = { kind: 'ok'; cycle: ExchangeCycle } | AcceptExchangeFailure

/**
 * A participant accepts their side of the swap an offer produced. One
 * acceptance covers all of the caller's moves, the cycle is `ACCEPTED` only
 * once every participant accepted, and accepting again answers the cycle
 * unchanged.
 *
 * Only participants accept: an admin cannot accept on a student's behalf. With
 * `cycleId`, a swap that replaced that cycle answers `claim-changed`.
 */
export function createAcceptExchange(deps: {
  exchanges: ExchangeRepository
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  return async function acceptExchange(
    offerId: string,
    userId: string,
    cycleId?: string,
  ): Promise<AcceptExchangeResult> {
    const offer = await deps.exchanges.findById(offerId)
    if (!offer) return { kind: 'not-found' }

    if (offer.creatorId !== userId && offer.targetUserId !== userId) return { kind: 'forbidden' }

    // An unclaimed offer, or one whose swap was cancelled, has nothing to accept.
    if (offer.cycle === null || offer.cycle.status === 'CANCELLED') return { kind: 'no-pending-cycle' }
    if (cycleId !== undefined && offer.cycle.id !== cycleId) return { kind: 'claim-changed' }

    // A repeat acceptance and an acceptance after admin approval acknowledge
    // consent already on file; they must not depend on the current Sigarra
    // response or rewrite anything.
    const hasPendingItems = offer.cycle.items.some((item) => item.userId === userId && item.status === 'PENDING')
    const settled = offer.cycle.status === 'ACCEPTED' || offer.cycle.adminState === 'TREATED' || !hasPendingItems
    if (!settled) {
      const fresh = await deps.verifyFreshEnrollments(
        offer.cycle.items.map((item) => ({ userId: item.userId, classIds: [item.fromClassId] })),
      )
      if (fresh.kind !== 'ok') return fresh
    }

    const outcome = await deps.exchanges.acceptCycle({ offerId, userId, cycleId: offer.cycle.id })

    switch (outcome.kind) {
      case 'accepted':
        return { kind: 'ok', cycle: outcome.cycle }
      case 'offer-not-found':
        return { kind: 'not-found' }
      case 'no-live-cycle':
        return { kind: 'no-pending-cycle' }
      case 'claim-changed':
        return { kind: 'claim-changed' }
      case 'not-participant':
        return { kind: 'forbidden' }
    }
  }
}
