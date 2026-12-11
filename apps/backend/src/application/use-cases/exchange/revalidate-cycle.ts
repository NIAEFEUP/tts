import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangeCycle, ExchangeRepository, RevalidatedInvalidItem } from '@/domain/ports/exchange.repository'

/** `statusReason` stored on the move a revalidation found unexecutable. */
export const REVALIDATION_INVALID_REASON = 'Participant is no longer enrolled in the class they give up'

/** `statusReason` stored on the collateral moves of a cycle a revalidation cancelled. */
export const REVALIDATION_CANCELLED_REASON = 'Cycle cancelled because a move became invalid'

export type RevalidateExchangeFailure =
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  /** Never claimed, or its swap was already cancelled (including by a re-claim race). */
  | { kind: 'no-pending-cycle' }
  | { kind: 'cycle-accepted' }

export type RevalidateExchangeResult =
  /** Every move still holds; only `lastValidatedAt` moved. */
  | { kind: 'validated'; cycle: ExchangeCycle }
  /** At least one move is unexecutable; the cycle and the offer are now cancelled. */
  | { kind: 'invalidated'; cycle: ExchangeCycle }
  | RevalidateExchangeFailure

/**
 * Re-checks the swap an offer produced against the participants' current
 * enrollments. A move is still executable while its student holds the class
 * they give up (`fromClassId`); the class they take is not re-checked because
 * nobody holds it yet.
 *
 * Participants and admins may revalidate — the verdict feeds both the student
 * UI and the admin panel. Anyone else is `forbidden`.
 *
 * Only enrollment is decided here: timetable clashes are reported by the
 * consumer, never turned into a verdict, so a valid swap keeps every status.
 */
export function createRevalidateExchange(deps: { exchanges: ExchangeRepository; enrollments: EnrollmentRepository }) {
  return async function revalidateExchange(
    offerId: string,
    actor: { id: string; isAdmin: boolean },
  ): Promise<RevalidateExchangeResult> {
    const offer = await deps.exchanges.findById(offerId)
    if (!offer) return { kind: 'not-found' }

    const isParticipant = offer.creatorId === actor.id || offer.targetUserId === actor.id
    if (!isParticipant && !actor.isAdmin) return { kind: 'forbidden' }

    // An unclaimed offer has no swap, and a cancelled one no longer exists.
    if (offer.cycle === null || offer.cycle.status === 'CANCELLED') return { kind: 'no-pending-cycle' }
    if (offer.cycle.status === 'ACCEPTED') return { kind: 'cycle-accepted' }

    const invalidItems: RevalidatedInvalidItem[] = []
    for (const item of offer.cycle.items) {
      if (await deps.enrollments.isEnrolledInClass(item.userId, item.fromClassId)) continue

      invalidItems.push({
        userId: item.userId,
        occurrenceId: item.occurrenceId,
        occurrenceYear: item.occurrenceYear,
        reason: REVALIDATION_INVALID_REASON,
      })
    }

    // The cycle state and the failing items are applied by the repository,
    // under the offer lock: a claim or an accept that landed since the read
    // answers `cycle-changed` instead of invalidating a newer swap.
    const outcome = await deps.exchanges.revalidateCycle({
      offerId,
      cycleId: offer.cycle.id,
      invalidItems,
      cancellationReason: REVALIDATION_CANCELLED_REASON,
    })

    switch (outcome.kind) {
      case 'validated':
        return { kind: 'validated', cycle: outcome.cycle }
      case 'invalidated':
        return { kind: 'invalidated', cycle: outcome.cycle }
      case 'offer-not-found':
        return { kind: 'not-found' }
      case 'no-live-cycle':
      case 'cycle-changed':
        return { kind: 'no-pending-cycle' }
      case 'cycle-accepted':
        return { kind: 'cycle-accepted' }
    }
  }
}
