import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type {
  ExchangeCycle,
  ExchangeOfferStatus,
  ExchangeRepository,
  ExchangeType,
  MaterialiseCycleRequest,
} from '@/domain/ports/exchange.repository'
import type { UserRepository } from '@/domain/ports/user.repository'
import type { ExchangePermutationViolation } from '@/domain/services/exchange-permutation'
import { findExchangePermutationViolation } from '@/domain/services/exchange-permutation'

import type { EnrollmentFreshnessFailure, VerifyFreshEnrollments } from './enrollment-freshness'

/**
 * Why an offer could not be turned into a cycle. Consumers map
 * `offer-not-found` and `second-participant-not-found` to `404`,
 * `offer-not-open`, `already-materialised` and `creator-not-enrolled` to
 * `409`, and the remaining kinds to `400`.
 */
export type MaterialiseCycleFailure =
  | { kind: 'forbidden' }
  | { kind: 'offer-not-found' }
  | { kind: 'offer-not-open'; status: Exclude<ExchangeOfferStatus, 'OPEN'> }
  | { kind: 'already-materialised' }
  | { kind: 'origin-mismatch'; offerType: ExchangeType }
  | { kind: 'self-participant' }
  | { kind: 'creator-not-enrolled' }
  | { kind: 'second-participant-not-found' }
  | { kind: 'second-participant-not-enrolled' }
  | { kind: 'invalid-permutation'; violation: ExchangePermutationViolation }
  | EnrollmentFreshnessFailure

/** The cycle a claim or assignment produced, still awaiting admin review. */
export type MaterialiseCycleResult = { kind: 'ok'; cycle: ExchangeCycle } | MaterialiseCycleFailure

/**
 * Turns a claimed marketplace offer or an assigned urgent offer into the cycle
 * the admin reviews. The offer holds the creator's move; the second participant
 * supplies only the fact that they join, and their move is the offer's reverse.
 * On success the offer is linked to the cycle, marked `MATCHED`, and its
 * `targetUserId` is set to the second participant.
 *
 * The preflight checks below give consumers clear failures. The repository
 * repeats the state checks inside its write transaction, because only that
 * transaction can enforce one live cycle per offer against a concurrent claim:
 * a second call answers `already-materialised` and writes nothing.
 *
 * Both sides are validated at materialisation time. The creator must still
 * hold the class they offered to leave: their enrollment was checked at
 * creation, but approving a later enrollment request can move them out of it.
 * The second participant must exist and be enrolled in the class they give up
 * (`offer.toClassId`). The marketplace listing filters to offers the viewer
 * can take, but that is a listing concern, not authorization: a claim request
 * may name any offer, and an admin assigns `URGENT` offers to any student.
 * Checking here covers both consumers, mirroring the `not-enrolled` rule in
 * `createCreateExchange`. These checks narrow the staleness window; the
 * approval-gate revalidation stays with #981, the on-demand endpoint with
 * #869.
 *
 * A `MATCHED` offer is treated as materialised regardless of its cycles. A
 * cancelled cycle only allows a re-claim when the offer is still `OPEN`.
 *
 * The resulting items are validated as a closed permutation with the same
 * domain rule direct exchange creation uses (#867): the classes given up by one
 * side are exactly the classes taken by the other, with no duplicate moves.
 *
 * Consumers: the claim route (#868, `MARKETPLACE`) and the admin assign route
 * (#874, `URGENT`). This use case has no HTTP route of its own.
 */
export function createMaterialiseCycle(deps: {
  exchanges: ExchangeRepository
  enrollments: EnrollmentRepository
  users: UserRepository
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  return async function materialiseCycle(input: MaterialiseCycleRequest): Promise<MaterialiseCycleResult> {
    const offer = await deps.exchanges.findById(input.offerId)
    if (!offer) return { kind: 'offer-not-found' }

    if (offer.type !== input.origin) return { kind: 'origin-mismatch', offerType: offer.type }
    if (offer.creatorId === input.secondParticipantId) return { kind: 'self-participant' }

    // A matched offer, or an open one that still has a live cycle, has already
    // been materialised. A cancelled cycle does not block a re-claim.
    if (offer.status === 'MATCHED' || (offer.cycle !== null && offer.cycle.status !== 'CANCELLED')) {
      return { kind: 'already-materialised' }
    }
    if (offer.status !== 'OPEN') return { kind: 'offer-not-open', status: offer.status }

    // The participant id is caller-supplied (an admin's for URGENT), so it can
    // be stale or mistyped. Answering here distinguishes an unknown user from
    // one who is merely not enrolled; the repository repeats the check for the
    // deletion race and for direct calls.
    const participant = await deps.users.findById(input.secondParticipantId)
    if (!participant) return { kind: 'second-participant-not-found' }

    const violation = findExchangePermutationViolation([
      {
        participantId: offer.creatorId,
        occurrenceId: offer.occurrenceId,
        occurrenceYear: offer.occurrenceYear,
        fromClassId: offer.fromClassId,
        toClassId: offer.toClassId,
      },
      {
        participantId: input.secondParticipantId,
        occurrenceId: offer.occurrenceId,
        occurrenceYear: offer.occurrenceYear,
        fromClassId: offer.toClassId,
        toClassId: offer.fromClassId,
      },
    ])
    if (violation) return { kind: 'invalid-permutation', violation }

    const creatorLocallyEnrolled = await deps.enrollments.isEnrolledInClass(offer.creatorId, offer.fromClassId)
    const secondLocallyEnrolled = await deps.enrollments.isEnrolledInClass(input.secondParticipantId, offer.toClassId)

    // Fresh Sigarra reads come before the local enrollment checks so any
    // stale cached rows are repaired first and cannot block a valid action.
    const fresh = await deps.verifyFreshEnrollments([
      { userId: offer.creatorId, classIds: [offer.fromClassId] },
      { userId: input.secondParticipantId, classIds: [offer.toClassId] },
    ])
    if (fresh.kind === 'exchange-enrollment-stale') {
      const creatorLocallyMissing = fresh.stale.some(
        (entry) => entry.userId === offer.creatorId && entry.classId === offer.fromClassId && !creatorLocallyEnrolled,
      )
      if (creatorLocallyMissing) return { kind: 'creator-not-enrolled' }
      const secondLocallyMissing = fresh.stale.some(
        (entry) =>
          entry.userId === input.secondParticipantId && entry.classId === offer.toClassId && !secondLocallyEnrolled,
      )
      if (secondLocallyMissing) return { kind: 'second-participant-not-enrolled' }
      return fresh
    }
    if (fresh.kind !== 'ok') return fresh

    // The offer must still be honourable: the creator's enrollment was checked
    // at creation, but approving a later enrollment request can have moved
    // them out of the class they offer to leave.
    if (!creatorLocallyEnrolled && !(await deps.enrollments.isEnrolledInClass(offer.creatorId, offer.fromClassId))) {
      return { kind: 'creator-not-enrolled' }
    }

    // The reverse move gives up the offer's destination class; the second
    // participant must actually hold it.
    if (
      !secondLocallyEnrolled &&
      !(await deps.enrollments.isEnrolledInClass(input.secondParticipantId, offer.toClassId))
    ) {
      return { kind: 'second-participant-not-enrolled' }
    }

    const outcome = await deps.exchanges.materialiseCycle({
      offerId: input.offerId,
      secondParticipantId: input.secondParticipantId,
      origin: input.origin,
      ...(input.adminUserId !== undefined ? { adminUserId: input.adminUserId } : {}),
    })

    switch (outcome.kind) {
      case 'created':
        return { kind: 'ok', cycle: outcome.cycle }
      case 'forbidden':
        return { kind: 'forbidden' }
      case 'offer-not-found':
        return { kind: 'offer-not-found' }
      case 'cycle-already-exists':
        return { kind: 'already-materialised' }
      case 'offer-not-open':
        return outcome.status === 'MATCHED'
          ? { kind: 'already-materialised' }
          : { kind: 'offer-not-open', status: outcome.status }
      case 'participant-not-found':
        return { kind: 'second-participant-not-found' }
    }
  }
}
