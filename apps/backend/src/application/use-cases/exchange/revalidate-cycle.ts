import type { ClassRepository, ClassSlot, ClassWithSlots } from '@/domain/ports/class.repository'
import type { EnrollmentRepository, StudentEnrollment } from '@/domain/ports/enrollment.repository'
import type {
  ExchangeCycle,
  ExchangeItem,
  ExchangeRepository,
  RevalidatedInvalidItem,
} from '@/domain/ports/exchange.repository'
import type { HeldLessonOrigin, TimetableConflict } from '@/domain/services/timetable-conflicts'
import { findTimetableConflicts } from '@/domain/services/timetable-conflicts'

import type { EnrollmentFreshnessFailure, VerifyFreshEnrollments } from './enrollment-freshness'

/** `statusReason` stored on the move a revalidation found unexecutable. */
export const REVALIDATION_INVALID_REASON = 'Participant is no longer enrolled in the class they give up'

/** `statusReason` stored on the collateral moves of a cycle a revalidation cancelled. */
export const REVALIDATION_CANCELLED_REASON = 'Cycle cancelled because a move became invalid'

/** A clash the swap would create, with the held lesson naming its course unit and class. */
export type ExchangeConflict = TimetableConflict<ClassSlot, ClassSlot & HeldLessonOrigin>

export type RevalidateExchangeFailure =
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  /** Never claimed, or its swap was already cancelled (including by a re-claim race). */
  | { kind: 'no-pending-cycle' }
  /** The caller named a cycle that another claim has since replaced. */
  | { kind: 'claim-changed' }
  | { kind: 'cycle-accepted' }
  | EnrollmentFreshnessFailure

export type RevalidateExchangeResult =
  /** Every move still holds; only `lastValidatedAt` moved. */
  | { kind: 'validated'; cycle: ExchangeCycle; conflicts: ExchangeConflict[] }
  /** At least one move is unexecutable; the cycle and the offer are now cancelled. */
  | { kind: 'invalidated'; cycle: ExchangeCycle; conflicts: ExchangeConflict[] }
  | RevalidateExchangeFailure

/**
 * One participant's move and the state both checks read, captured once before
 * the write so the verdict and the reported clashes describe the same instant.
 */
type MoveSnapshot = {
  item: ExchangeItem
  /** The class the move joins, or `null` when it vanished from the catalog. */
  joined: ClassWithSlots | null
  enrolled: StudentEnrollment[]
}

/** The clashes the swap would create, per participant, from an already-read snapshot. */
function findConflicts(moves: readonly MoveSnapshot[]): ExchangeConflict[] {
  const movesByUser = new Map<string, MoveSnapshot[]>()
  for (const move of moves) {
    const current = movesByUser.get(move.item.userId)
    if (current) current.push(move)
    else movesByUser.set(move.item.userId, [move])
  }

  const conflicts: ExchangeConflict[] = []

  for (const userMoves of movesByUser.values()) {
    const first = userMoves[0]
    if (first === undefined) continue

    type HeldSlot = ClassSlot & HeldLessonOrigin
    const toHeld = (slots: readonly ClassSlot[], origin: HeldLessonOrigin): HeldSlot[] =>
      slots.map((slot) => ({ ...slot, ...origin }))

    // Every class this participant gives up is outgoing: the same student can
    // move several course units in a direct swap, so filter by fromClassId
    // rather than dropping every enrollment in a moved occurrence.
    const outgoingClassIds = new Set(userMoves.map(({ item }) => item.fromClassId))
    const kept = first.enrolled
      .filter((enrollment) => !outgoingClassIds.has(enrollment.class.id))
      .flatMap((enrollment) =>
        toHeld(enrollment.class.slots, {
          occurrenceId: enrollment.occurrence.id,
          occurrenceYear: enrollment.occurrence.year,
          classId: enrollment.class.id,
          className: enrollment.class.name,
        }),
      )

    const joined: Array<{ move: ExchangeItem; slots: HeldSlot[] }> = []
    for (const { item, joined: joinedClass } of userMoves) {
      if (joinedClass === null) continue
      joined.push({
        move: item,
        slots: toHeld(joinedClass.slots, {
          occurrenceId: item.occurrenceId,
          occurrenceYear: item.occurrenceYear,
          classId: joinedClass.id,
          className: joinedClass.name,
        }),
      })
    }

    // Compare each destination against the classes the student keeps and the
    // other destinations of the same swap. Earlier destinations only, so an
    // overlap between two joined classes is reported once.
    joined.forEach(({ move, slots }, index) => {
      const earlierDestinations = joined.slice(0, index).flatMap((destination) => destination.slots)
      conflicts.push(
        ...findTimetableConflicts({
          userId: move.userId,
          occurrenceId: move.occurrenceId,
          occurrenceYear: move.occurrenceYear,
          taken: slots,
          held: [...kept, ...earlierDestinations],
        }),
      )
    })
  }

  return conflicts
}

/**
 * Re-checks the swap an offer produced against the participants' current
 * enrollments. A move is still executable while its student holds the class
 * they give up (`fromClassId`); the class they take is not re-checked because
 * nobody holds it yet.
 *
 * Participants and admins may revalidate — the verdict feeds both the student
 * UI and the admin panel. Anyone else is `forbidden`.
 *
 * Enrollment alone decides the verdict. Timetable clashes are reported in
 * `conflicts` for a swap that passed, and never cancel anything: severity is a
 * presentation policy, so the consumer decides what to show or block.
 */
export function createRevalidateExchange(deps: {
  exchanges: ExchangeRepository
  enrollments: EnrollmentRepository
  classes: ClassRepository
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  return async function revalidateExchange(
    offerId: string,
    actor: { id: string; isAdmin: boolean },
    cycleId?: string,
  ): Promise<RevalidateExchangeResult> {
    const offer = await deps.exchanges.findById(offerId)
    if (!offer) return { kind: 'not-found' }

    const isParticipant = offer.creatorId === actor.id || offer.targetUserId === actor.id
    if (!isParticipant && !actor.isAdmin) return { kind: 'forbidden' }

    // An unclaimed offer has no swap, and a cancelled one no longer exists.
    if (offer.cycle === null || offer.cycle.status === 'CANCELLED') return { kind: 'no-pending-cycle' }
    if (cycleId !== undefined && offer.cycle.id !== cycleId) return { kind: 'claim-changed' }
    if (offer.cycle.status === 'ACCEPTED' || offer.cycle.adminState === 'TREATED') return { kind: 'cycle-accepted' }

    // A confirmed stale move is exactly the verdict this endpoint exists to
    // record, so it feeds the invalidation path below. Only checks that could
    // not complete (Sigarra unavailable, catalog mismatch) fail closed.
    const fresh = await deps.verifyFreshEnrollments(
      offer.cycle.items.map((item) => ({ userId: item.userId, classIds: [item.fromClassId] })),
    )
    let staleInvalidItems: RevalidatedInvalidItem[] = []
    if (fresh.kind === 'exchange-enrollment-stale') {
      staleInvalidItems = offer.cycle.items
        .filter((item) =>
          fresh.stale.some((missing) => missing.userId === item.userId && missing.classId === item.fromClassId),
        )
        .map((item) => ({
          userId: item.userId,
          occurrenceId: item.occurrenceId,
          occurrenceYear: item.occurrenceYear,
          reason: REVALIDATION_INVALID_REASON,
        }))
      if (staleInvalidItems.length === 0) return fresh
    } else if (fresh.kind !== 'ok') {
      return fresh
    }

    // Read the whole snapshot before the write: the verdict and the reported
    // clashes must describe the same timetable. Re-reading after the write
    // could report clashes from a schedule the verdict never saw.
    const moves: MoveSnapshot[] = []
    const enrolledByUser = new Map<string, StudentEnrollment[]>()
    for (const item of offer.cycle.items) {
      let enrolled = enrolledByUser.get(item.userId)
      if (enrolled === undefined) {
        enrolled = await deps.enrollments.findByUserId(item.userId)
        enrolledByUser.set(item.userId, enrolled)
      }
      moves.push({
        item,
        joined: await deps.classes.findById(item.toClassId),
        enrolled,
      })
    }

    const invalidItems: RevalidatedInvalidItem[] = []
    const seenInvalid = new Set<string>()
    const addInvalid = (invalid: RevalidatedInvalidItem) => {
      const key = `${invalid.userId}:${invalid.occurrenceId}:${invalid.occurrenceYear}`
      if (seenInvalid.has(key)) return
      seenInvalid.add(key)
      invalidItems.push(invalid)
    }
    for (const invalid of staleInvalidItems) addInvalid(invalid)
    for (const { item, enrolled } of moves) {
      if (enrolled.some((enrollment) => enrollment.class.id === item.fromClassId)) continue
      addInvalid({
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
        return { kind: 'validated', cycle: outcome.cycle, conflicts: findConflicts(moves) }
      case 'invalidated':
        return { kind: 'invalidated', cycle: outcome.cycle, conflicts: [] }
      case 'offer-not-found':
        return { kind: 'not-found' }
      case 'no-live-cycle':
        return { kind: 'no-pending-cycle' }
      case 'cycle-changed':
        return { kind: cycleId === undefined ? 'no-pending-cycle' : 'claim-changed' }
      case 'cycle-accepted':
        return { kind: 'cycle-accepted' }
    }
  }
}
