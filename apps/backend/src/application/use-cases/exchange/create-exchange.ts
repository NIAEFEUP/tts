import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type {
  ExchangeRepository,
  ExchangeRequest,
  ExchangeType,
  NewExchangeOffer,
} from '@/domain/ports/exchange.repository'
import type { ExchangePeriod, ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { OccurrenceRepository } from '@/domain/ports/occurrence.repository'

import type { EnrollmentFreshnessFailure, VerifyFreshEnrollments } from './enrollment-freshness'

/** The single move a marketplace or urgent offer proposes. */
export type CreateExchangeMove = {
  /** Optional in the body; when present it must be the session user. */
  userId?: string
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
}

export type CreateExchangeInput = {
  creatorId: string
  type: ExchangeType
  message: string | null
  move: CreateExchangeMove
  /** Cancel an identical open offer instead of failing with `duplicate`. */
  replace: boolean
}

/** Why an offer was rejected before or during the write. */
export type CreateExchangeFailure =
  | { kind: 'type-not-supported' }
  | { kind: 'foreign-user' }
  | { kind: 'invalid-class' }
  | { kind: 'occurrence-not-found' }
  | { kind: 'exchange-period-closed' }
  | { kind: 'not-enrolled' }
  | EnrollmentFreshnessFailure
  | { kind: 'duplicate' }

export type CreateExchangeResult = { kind: 'ok'; offer: ExchangeRequest } | CreateExchangeFailure

export function isPeriodOpen(periods: readonly ExchangePeriod[], now: number): boolean {
  return periods.some((period) => period.startsAt.getTime() <= now && period.endsAt.getTime() >= now)
}

/**
 * Creation rules for a marketplace or urgent offer:
 *
 * - `DIRECT` is handled by its own flow (#867), never here;
 * - the move's `userId`, when supplied, must be the session user;
 * - `fromClassId` and `toClassId` must differ;
 * - the occurrence must exist and have an exchange period open now;
 * - the creator must be enrolled in the class they propose to leave.
 *
 * The offer stores one move flat on itself. No `ExchangeItem` or
 * `ExchangeCycle` is written: those appear only when the offer is claimed or
 * assigned. The repository owns the duplicate/replace decision, after locking
 * the creator, so concurrent submissions cannot both succeed.
 */
export function createCreateExchange(deps: {
  exchanges: ExchangeRepository
  enrollments: EnrollmentRepository
  occurrences: OccurrenceRepository
  periods: ExchangePeriodsRepository
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  return async function createExchange(input: CreateExchangeInput): Promise<CreateExchangeResult> {
    if (input.type === 'DIRECT') return { kind: 'type-not-supported' }

    const { move } = input
    if (move.userId !== undefined && move.userId !== input.creatorId) return { kind: 'foreign-user' }
    if (move.fromClassId === move.toClassId) return { kind: 'invalid-class' }

    const occurrence = await deps.occurrences.findById(move.occurrenceId, move.occurrenceYear)
    if (!occurrence) return { kind: 'occurrence-not-found' }

    const periods = await deps.periods.findByOccurrence(move.occurrenceId, move.occurrenceYear)
    if (!isPeriodOpen(periods, Date.now())) return { kind: 'exchange-period-closed' }

    const locallyEnrolled = await deps.enrollments.isEnrolledInClass(input.creatorId, move.fromClassId)
    const fresh = await deps.verifyFreshEnrollments([{ userId: input.creatorId, classIds: [move.fromClassId] }])
    if (fresh.kind === 'exchange-enrollment-stale') {
      return locallyEnrolled ? fresh : { kind: 'not-enrolled' }
    }
    if (fresh.kind !== 'ok') return fresh

    if (!locallyEnrolled && !(await deps.enrollments.isEnrolledInClass(input.creatorId, move.fromClassId))) {
      return { kind: 'not-enrolled' }
    }

    const offer: NewExchangeOffer = {
      creatorId: input.creatorId,
      // Narrowed by the DIRECT check above.
      type: input.type,
      message: input.message,
      occurrenceId: move.occurrenceId,
      occurrenceYear: move.occurrenceYear,
      fromClassId: move.fromClassId,
      toClassId: move.toClassId,
      replace: input.replace,
    }

    const outcome = await deps.exchanges.createOffer(offer)
    switch (outcome.kind) {
      case 'created':
        return { kind: 'ok', offer: outcome.offer }
      case 'duplicate':
        return { kind: 'duplicate' }
      case 'invalid-class':
        return { kind: 'invalid-class' }
    }
  }
}
