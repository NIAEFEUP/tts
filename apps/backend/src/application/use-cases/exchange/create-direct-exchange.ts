import type { ClassRepository, ClassSlot, ClassWithSlots } from '@/domain/ports/class.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangeRepository, ExchangeRequest, NewDirectExchangeItem } from '@/domain/ports/exchange.repository'
import type { ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { OccurrenceRepository } from '@/domain/ports/occurrence.repository'
import type { UserRepository } from '@/domain/ports/user.repository'
import type { ExchangePermutationViolation } from '@/domain/services/exchange-permutation'
import { findExchangePermutationViolation } from '@/domain/services/exchange-permutation'
import type { HeldLessonOrigin } from '@/domain/services/timetable-conflicts'
import { findTimetableConflicts } from '@/domain/services/timetable-conflicts'

import { isPeriodOpen } from './create-exchange'
import type { EnrollmentFreshnessFailure, VerifyFreshEnrollments } from './enrollment-freshness'

/** One move of a direct exchange, as `POST /exchanges` receives it. */
export type DirectExchangeMove = {
  /** Whose move this is; omitted means the session user. */
  userId?: string
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
}

export type CreateDirectExchangeInput = {
  creatorId: string
  /** Every move of the bundle: one per participant per course unit. */
  items: DirectExchangeMove[]
  /** Cancel an identical pending direct exchange instead of failing with `duplicate`. */
  replace: boolean
}

type OccurrenceRef = { occurrenceId: number; occurrenceYear: number }

/** Why a direct exchange was rejected. Nothing is written for any of them. */
export type CreateDirectExchangeFailure =
  /** The moves do not involve exactly two students, one of them the creator. */
  | { kind: 'invalid-participants' }
  | { kind: 'participant-not-found'; userId: string }
  /** A move leaves and joins the same class, or names a class outside its occurrence. */
  | { kind: 'invalid-class' }
  | ({ kind: 'occurrence-not-found' } & OccurrenceRef)
  | { kind: 'invalid-permutation'; violation: ExchangePermutationViolation }
  | ({ kind: 'exchange-period-closed' } & OccurrenceRef)
  | { kind: 'not-enrolled'; userId: string; classId: number }
  | { kind: 'classes-overlap'; userId: string }
  | EnrollmentFreshnessFailure
  | { kind: 'duplicate'; createdByOtherStudent: boolean }

export type CreateDirectExchangeResult = { kind: 'ok'; offer: ExchangeRequest } | CreateDirectExchangeFailure

/**
 * Lesson types that never block a swap, as in the legacy overlap check: a
 * lecture (`T`) is shared by every class of the course unit and an optional
 * lesson (`O`) can be skipped.
 */
const NON_BLOCKING_LESSON_TYPES = new Set(['T', 'O'])

const isBlocking = (slot: { lessonType: string }) => !NON_BLOCKING_LESSON_TYPES.has(slot.lessonType)

const occurrenceKey = (ref: OccurrenceRef) => `${ref.occurrenceId}:${ref.occurrenceYear}`

/**
 * Creation rules for a direct exchange, the one flow whose cycle exists from
 * the start:
 *
 * - every move belongs to the creator or to exactly one other student;
 * - a move never leaves and joins the same class;
 * - every occurrence exists and both classes of each move belong to it;
 * - the moves form a closed permutation per occurrence, so a two-student swap
 *   over one course unit is exactly two moves and over two units four;
 * - every occurrence involved has an exchange period open now;
 * - the other student exists, and each student is enrolled in every class
 *   they give up;
 * - no student ends up with two blocking lessons (anything but `T` and `O`)
 *   of different course units at the same time.
 *
 * A single failing move rejects the whole request: nothing is ever partially
 * created. The repository writes the offer, the cycle, its participants and
 * items in one transaction, and owns the duplicate/replace decision under
 * both students' locks.
 */
export function createCreateDirectExchange(deps: {
  exchanges: ExchangeRepository
  enrollments: EnrollmentRepository
  occurrences: OccurrenceRepository
  periods: ExchangePeriodsRepository
  classes: ClassRepository
  users: UserRepository
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  return async function createDirectExchange(input: CreateDirectExchangeInput): Promise<CreateDirectExchangeResult> {
    const items: NewDirectExchangeItem[] = input.items.map((item) => ({
      userId: item.userId ?? input.creatorId,
      occurrenceId: item.occurrenceId,
      occurrenceYear: item.occurrenceYear,
      fromClassId: item.fromClassId,
      toClassId: item.toClassId,
    }))

    const participants = new Set(items.map((item) => item.userId))
    const [targetUserId] = [...participants].filter((userId) => userId !== input.creatorId)
    if (participants.size !== 2 || !participants.has(input.creatorId) || targetUserId === undefined) {
      return { kind: 'invalid-participants' }
    }

    if (items.some((item) => item.fromClassId === item.toClassId)) return { kind: 'invalid-class' }

    const occurrences = new Map<string, OccurrenceRef>()
    for (const { occurrenceId, occurrenceYear } of items) {
      occurrences.set(occurrenceKey({ occurrenceId, occurrenceYear }), { occurrenceId, occurrenceYear })
    }

    for (const occurrence of occurrences.values()) {
      if (!(await deps.occurrences.findById(occurrence.occurrenceId, occurrence.occurrenceYear))) {
        return { kind: 'occurrence-not-found', ...occurrence }
      }
    }

    // Read every class once, from live data: the composite FKs would reject a
    // class outside its occurrence too, but only as a driver error.
    const classes = new Map<number, ClassWithSlots>()
    for (const classId of new Set(items.flatMap((item) => [item.fromClassId, item.toClassId]))) {
      const found = await deps.classes.findById(classId)
      if (found) classes.set(classId, found)
    }
    const belongs = (classId: number, ref: OccurrenceRef) => {
      const found = classes.get(classId)
      return found?.occurrenceId === ref.occurrenceId && found.occurrenceYear === ref.occurrenceYear
    }
    if (items.some((item) => !belongs(item.fromClassId, item) || !belongs(item.toClassId, item))) {
      return { kind: 'invalid-class' }
    }

    const violation = findExchangePermutationViolation(
      items.map(({ userId, ...move }) => ({ participantId: userId, ...move })),
    )
    if (violation) return { kind: 'invalid-permutation', violation }

    const now = Date.now()
    for (const occurrence of occurrences.values()) {
      const periods = await deps.periods.findByOccurrence(occurrence.occurrenceId, occurrence.occurrenceYear)
      if (!isPeriodOpen(periods, now)) return { kind: 'exchange-period-closed', ...occurrence }
    }

    // The creator is the session user; the other id comes from the body.
    if (!(await deps.users.findById(targetUserId))) return { kind: 'participant-not-found', userId: targetUserId }

    const locallyMissing = new Set<string>()
    for (const item of items) {
      if (await deps.enrollments.isEnrolledInClass(item.userId, item.fromClassId)) continue
      locallyMissing.add(`${item.userId}:${item.fromClassId}`)
    }

    const fresh = await deps.verifyFreshEnrollments(
      items.map((item) => ({ userId: item.userId, classIds: [item.fromClassId] })),
    )
    if (fresh.kind === 'exchange-enrollment-stale') {
      const locallyAbsent = fresh.stale.find((entry) => locallyMissing.has(`${entry.userId}:${entry.classId}`))
      if (locallyAbsent) {
        return { kind: 'not-enrolled', userId: locallyAbsent.userId, classId: locallyAbsent.classId }
      }
      return fresh
    }
    if (fresh.kind !== 'ok') return fresh

    for (const item of items) {
      if (!locallyMissing.has(`${item.userId}:${item.fromClassId}`)) continue
      if (!(await deps.enrollments.isEnrolledInClass(item.userId, item.fromClassId))) {
        return { kind: 'not-enrolled', userId: item.userId, classId: item.fromClassId }
      }
    }

    for (const userId of participants) {
      if (await createsOverlap(deps, userId, items, classes)) return { kind: 'classes-overlap', userId }
    }

    // The creator's moves come first so the offer flattens one of theirs.
    const ordered = [
      ...items.filter((item) => item.userId === input.creatorId),
      ...items.filter((item) => item.userId !== input.creatorId),
    ]

    const outcome = await deps.exchanges.createDirectExchange({
      creatorId: input.creatorId,
      targetUserId,
      items: ordered,
      replace: input.replace,
    })

    switch (outcome.kind) {
      case 'created':
        return { kind: 'ok', offer: outcome.offer }
      case 'duplicate':
        return { kind: 'duplicate', createdByOtherStudent: outcome.createdByOtherStudent }
    }
  }
}

/**
 * Whether the student's timetable after the swap would put two blocking
 * lessons of different course units on top of each other. Only clashes the
 * swap introduces are checked: each class the student joins against the
 * classes they keep and the other classes they join.
 */
async function createsOverlap(
  deps: { enrollments: EnrollmentRepository },
  userId: string,
  items: readonly NewDirectExchangeItem[],
  classes: ReadonlyMap<number, ClassWithSlots>,
): Promise<boolean> {
  const moves = items.filter((item) => item.userId === userId)
  const outgoingClassIds = new Set(moves.map((move) => move.fromClassId))

  type HeldSlot = ClassSlot & HeldLessonOrigin
  const toHeld = (slots: readonly ClassSlot[], origin: HeldLessonOrigin): HeldSlot[] =>
    slots.filter(isBlocking).map((slot) => ({ ...slot, ...origin }))

  const kept = (await deps.enrollments.findByUserId(userId))
    .filter((enrollment) => !outgoingClassIds.has(enrollment.class.id))
    .flatMap((enrollment) =>
      toHeld(enrollment.class.slots, {
        occurrenceId: enrollment.occurrence.id,
        occurrenceYear: enrollment.occurrence.year,
        classId: enrollment.class.id,
        className: enrollment.class.name,
      }),
    )

  const joined = moves.map((move) => {
    const joinedClass = classes.get(move.toClassId)
    if (!joinedClass) throw new Error(`Class ${move.toClassId} was validated but is missing`)
    return {
      move,
      slots: toHeld(joinedClass.slots, {
        occurrenceId: move.occurrenceId,
        occurrenceYear: move.occurrenceYear,
        classId: joinedClass.id,
        className: joinedClass.name,
      }),
    }
  })
  const allJoined = joined.flatMap(({ slots }) => slots)

  return joined.some(
    ({ move, slots }) =>
      findTimetableConflicts({
        userId,
        occurrenceId: move.occurrenceId,
        occurrenceYear: move.occurrenceYear,
        taken: slots,
        held: [...kept, ...allJoined],
      }).length > 0,
  )
}
