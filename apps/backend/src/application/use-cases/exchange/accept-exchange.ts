import type { ExchangeCycle, ExchangeRepository } from '@/domain/ports/exchange.repository'

export type AcceptExchangeFailure = { kind: 'not-found' } | { kind: 'forbidden' } | { kind: 'no-pending-cycle' }

export type AcceptExchangeResult = { kind: 'ok'; cycle: ExchangeCycle } | AcceptExchangeFailure

/**
 * A participant accepts their side of the swap an offer produced. One
 * acceptance covers all of the caller's moves, the cycle is `ACCEPTED` only
 * once every participant accepted, and accepting again answers the cycle
 * unchanged.
 *
 * Only participants accept: an admin cannot accept on a student's behalf.
 */
export function createAcceptExchange(deps: { exchanges: ExchangeRepository }) {
  return async function acceptExchange(offerId: string, userId: string): Promise<AcceptExchangeResult> {
    const offer = await deps.exchanges.findById(offerId)
    if (!offer) return { kind: 'not-found' }

    if (offer.creatorId !== userId && offer.targetUserId !== userId) return { kind: 'forbidden' }

    // An unclaimed offer, or one whose swap was cancelled, has nothing to accept.
    if (offer.cycle === null || offer.cycle.status === 'CANCELLED') return { kind: 'no-pending-cycle' }

    const outcome = await deps.exchanges.acceptCycle({ offerId, userId })

    switch (outcome.kind) {
      case 'accepted':
        return { kind: 'ok', cycle: outcome.cycle }
      case 'offer-not-found':
        return { kind: 'not-found' }
      case 'no-live-cycle':
        return { kind: 'no-pending-cycle' }
      case 'not-participant':
        return { kind: 'forbidden' }
    }
  }
}
