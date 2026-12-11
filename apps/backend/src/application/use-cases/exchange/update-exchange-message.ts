import type { ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'

export type UpdateExchangeMessageFailure =
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'not-urgent' }
  | { kind: 'offer-not-open' }

export type UpdateExchangeMessageResult = { kind: 'ok'; offer: ExchangeRequest } | UpdateExchangeMessageFailure

/**
 * Rewrites the justification of an `URGENT` offer while it is still `OPEN`.
 *
 * Only the creator may edit, and an admin is not special here: editing the
 * justification is the student's act, exactly as accepting their side of a swap
 * is, so a non-creator is `forbidden` even when they hold `ADMIN`/`SUPERUSER`.
 *
 * The offer's type and state are checked by the repository inside its write
 * transaction, under the offer lock, so a claim, a cancel or an accept that
 * lands concurrently cannot be edited past: a non-`URGENT` offer answers
 * `not-urgent`, and one that already left `OPEN` answers `offer-not-open`.
 */
export function createUpdateExchangeMessage(deps: { exchanges: ExchangeRepository }) {
  return async function updateExchangeMessage(
    offerId: string,
    actorId: string,
    message: string,
  ): Promise<UpdateExchangeMessageResult> {
    const offer = await deps.exchanges.findById(offerId)
    if (!offer) return { kind: 'not-found' }

    if (offer.creatorId !== actorId) return { kind: 'forbidden' }

    const outcome = await deps.exchanges.updateMessage({ offerId, message })

    switch (outcome.kind) {
      case 'updated':
        return { kind: 'ok', offer: outcome.offer }
      case 'offer-not-found':
        return { kind: 'not-found' }
      case 'not-urgent':
        return { kind: 'not-urgent' }
      case 'offer-not-open':
        return { kind: 'offer-not-open' }
    }
  }
}
