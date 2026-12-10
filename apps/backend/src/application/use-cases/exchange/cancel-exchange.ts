import type { ExchangeOfferStatus, ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'

export type CancelExchangeFailure =
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'offer-closed'; status: Extract<ExchangeOfferStatus, 'CANCELLED' | 'EXPIRED'> }
  | { kind: 'cycle-accepted' }

export type CancelExchangeResult = { kind: 'ok'; offer: ExchangeRequest } | CancelExchangeFailure

/**
 * Cancels an offer and the swap it produced, if any. Only the creator or an
 * admin may cancel; the other participant of a claimed or assigned offer
 * cannot. A swap every participant accepted can no longer be cancelled.
 */
export function createCancelExchange(deps: { exchanges: ExchangeRepository }) {
  return async function cancelExchange(
    offerId: string,
    actor: { id: string; isAdmin: boolean },
  ): Promise<CancelExchangeResult> {
    const offer = await deps.exchanges.findById(offerId)
    if (!offer) return { kind: 'not-found' }

    const isCreator = offer.creatorId === actor.id
    if (!isCreator && !actor.isAdmin) return { kind: 'forbidden' }

    // The offer and cycle states are checked by the repository, under the
    // offer lock.
    const reason = isCreator ? 'Cancelled by the offer creator' : 'Cancelled by an admin'
    const outcome = await deps.exchanges.cancelOffer({ offerId, reason })

    switch (outcome.kind) {
      case 'cancelled':
        return { kind: 'ok', offer: outcome.offer }
      case 'offer-not-found':
        return { kind: 'not-found' }
      case 'offer-closed':
        return { kind: 'offer-closed', status: outcome.status }
      case 'cycle-accepted':
        return { kind: 'cycle-accepted' }
    }
  }
}
