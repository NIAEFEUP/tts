import type { ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'

export type WithdrawClaimFailure =
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'claim-changed' }
  | { kind: 'no-pending-cycle' }
  | { kind: 'cycle-accepted' }
  /** A direct exchange has no claim: its swap was proposed with the other student named. */
  | { kind: 'direct-exchange' }

export type WithdrawClaimResult = { kind: 'ok'; offer: ExchangeRequest } | WithdrawClaimFailure

/**
 * Undoes the claim or assignment on an offer: the swap it produced is
 * cancelled and the offer goes back to `OPEN`, so someone else can claim it.
 * The claimer can back out, the creator can reject the claimer, and an admin
 * can do either. A swap every participant accepted can no longer be withdrawn.
 */
export function createWithdrawClaim(deps: { exchanges: ExchangeRepository }) {
  return async function withdrawClaim(
    offerId: string,
    actor: { id: string; isAdmin: boolean },
  ): Promise<WithdrawClaimResult> {
    const offer = await deps.exchanges.findById(offerId)
    if (!offer) return { kind: 'not-found' }

    // Reopening a direct exchange would turn it into an offer anyone could
    // claim; it is cancelled instead (DELETE /exchanges/:id). Only its
    // participants and admins may learn that from this route, so the actor
    // check runs first: a stranger always gets 403.
    if (offer.type === 'DIRECT') {
      const isParticipant = offer.creatorId === actor.id || offer.targetUserId === actor.id
      if (!isParticipant && !actor.isAdmin) return { kind: 'forbidden' }
      return { kind: 'direct-exchange' }
    }

    // Checked before the actor: once the claim is gone the claimer is no
    // longer the claimer, so a repeated withdrawal answers 409, not 403.
    const liveCycle = offer.status === 'MATCHED' && offer.cycle?.status !== 'CANCELLED' ? offer.cycle : null
    if (!liveCycle) return { kind: 'no-pending-cycle' }

    const isClaimer = offer.targetUserId !== null && offer.targetUserId === actor.id
    const isCreator = offer.creatorId === actor.id
    if (!isClaimer && !isCreator && !actor.isAdmin) return { kind: 'forbidden' }

    // The claim can change between this read and the repository's lock. The
    // repository re-checks the live cycle under the lock, so a request
    // authorised against an old claim cannot cancel a newer one.
    const reason = isClaimer
      ? 'Claim withdrawn by the claimer'
      : isCreator
        ? 'Claim rejected by the offer creator'
        : 'Claim withdrawn by an admin'
    const outcome = await deps.exchanges.withdrawClaim({ offerId, reason, cycleId: liveCycle.id })

    switch (outcome.kind) {
      case 'withdrawn':
        return { kind: 'ok', offer: outcome.offer }
      case 'offer-not-found':
        return { kind: 'not-found' }
      case 'claim-changed':
        return { kind: 'claim-changed' }
      case 'no-live-cycle':
        return { kind: 'no-pending-cycle' }
      case 'cycle-accepted':
        return { kind: 'cycle-accepted' }
    }
  }
}
