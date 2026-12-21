import type { ExchangeOfferStatus, ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'

export type CancelExchangeFailure =
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'offer-closed'; status: Extract<ExchangeOfferStatus, 'CANCELLED' | 'EXPIRED'> }
  | { kind: 'cycle-accepted' }

export type CancelExchangeResult = { kind: 'ok'; offer: ExchangeRequest } | CancelExchangeFailure

/**
 * Cancels an offer and the swap it produced, if any. The creator or an admin
 * may cancel any offer; the recipient of a DIRECT exchange may also decline it.
 * The claimer/assignee of a MARKETPLACE or URGENT offer cannot cancel the offer
 * itself. A swap every participant accepted can no longer be cancelled.
 */
export function createCancelExchange(deps: { exchanges: ExchangeRepository }) {
  return async function cancelExchange(
    offerId: string,
    actor: { id: string; isAdmin: boolean },
  ): Promise<CancelExchangeResult> {
    const offer = await deps.exchanges.findById(offerId)
    if (!offer) return { kind: 'not-found' }

    const isCreator = offer.creatorId === actor.id
    const isDirectRecipient = offer.type === 'DIRECT' && offer.targetUserId === actor.id
    if (!isCreator && !isDirectRecipient && !actor.isAdmin) return { kind: 'forbidden' }

    // The offer and cycle states are checked by the repository, under the
    // offer lock.
    const reason = isCreator
      ? 'Cancelled by the offer creator'
      : isDirectRecipient
        ? 'Cancelled by the direct exchange recipient'
        : 'Cancelled by an admin'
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
