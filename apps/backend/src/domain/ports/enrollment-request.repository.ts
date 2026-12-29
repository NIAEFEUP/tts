// Read/write contract for the authenticated student's enrollment/drop
// requests. Routes and use-cases depend on this interface; the Prisma
// implementation lives in `infrastructure/database/repositories/`.

import type { CourseUnitSemester } from './course-unit.repository'

/** Lifecycle of a request. `CANCELLED` means the student withdrew every option. */
export type EnrollmentRequestStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'PARTIALLY_ACCEPTED' | 'CANCELLED'

/**
 * Admin progress on a request. `PARTIALLY_TREATED` means some options are still
 * waiting for their admin; `TREATED` means every option was handled, whichever
 * way. The outcome of the request lives in `status`.
 */
export type EnrollmentRequestAdminState =
  | 'UNTREATED'
  | 'TREATED'
  | 'REJECTED'
  | 'AWAITING_INFORMATION'
  | 'PARTIALLY_TREATED'

/**
 * Decision of a single option, mirroring `EnrollmentRequestOptionState`.
 * `CANCELLED` is set by the student and only for an `UNTREATED` option.
 */
export type EnrollmentRequestOptionAdminState = 'UNTREATED' | 'TREATED' | 'REJECTED' | 'CANCELLED'

/**
 * One option of a request, enriched with the occurrence and course-unit data
 * the UI renders. An occurrence is the `(id, year)` pair because Sigarra reuses
 * ids across academic years.
 */
export type EnrollmentRequestOption = {
  occurrence: {
    id: number
    year: number
    /** 1 = first semester, 2 = second. Lives on the occurrence, not the unit. */
    semester: CourseUnitSemester
    courseUnit: {
      id: number
      acronym: string
      name: string
    }
  }
  /** `true` = enroll in the occurrence, `false` = drop it. */
  enrolling: boolean
  /** How the admin responsible for this occurrence decided the option. */
  adminState: EnrollmentRequestOptionAdminState
}

/** A request as returned by the API, independent of transport formatting. */
export type EnrollmentRequest = {
  id: string
  userId: string
  status: EnrollmentRequestStatus
  adminState: EnrollmentRequestAdminState
  createdAt: Date
  updatedAt: Date
  options: EnrollmentRequestOption[]
}

/** The option shape accepted when creating a request. */
export type NewEnrollmentRequestOption = {
  occurrenceId: number
  occurrenceYear: number
  enrolling: boolean
}

/** Natural key of one option: an occurrence is the `(id, year)` pair. */
export type EnrollmentRequestOptionKey = {
  occurrenceId: number
  occurrenceYear: number
}

/** Result of withdrawing a whole request. */
export type WithdrawEnrollmentRequestOutcome = 'withdrawn' | 'not-pending' | 'partially-decided'

/** Result of withdrawing one option. */
export type CancelEnrollmentRequestOptionOutcome =
  | { kind: 'cancelled'; request: EnrollmentRequest }
  | { kind: 'not-found' }
  | { kind: 'not-pending' }
  | { kind: 'already-decided' }

/**
 * Result of a create attempt. `duplicate` means an active (non-cancelled)
 * option already covers that occurrence, discovered inside the write
 * transaction so concurrent submissions cannot both succeed.
 */
export type CreateEnrollmentRequestOutcome =
  | { kind: 'created'; request: EnrollmentRequest }
  | { kind: 'duplicate'; occurrenceId: number; occurrenceYear: number }

export type EnrollmentRequestRepository = {
  /** Every request owned by `userId`, newest first. */
  findByUserId(userId: string): Promise<EnrollmentRequest[]>

  /** A single request, or `null` when no row matches. Ownership is checked by the caller. */
  findById(id: string): Promise<EnrollmentRequest | null>

  /**
   * Creates the request and all of its options atomically, after serializing
   * submissions for the same student. The duplicate check and the insert share
   * one transaction, so two concurrent requests cannot both create an active
   * option for the same occurrence.
   */
  create(input: { userId: string; options: NewEnrollmentRequestOption[] }): Promise<CreateEnrollmentRequestOutcome>

  /**
   * Withdraws a whole request, but only while every option is still
   * `UNTREATED`. `partially-decided` means an admin already handled an option;
   * the student must then cancel the remaining options one by one. A successful
   * withdrawal marks every option `CANCELLED` and the request `CANCELLED`.
   */
  withdraw(id: string): Promise<WithdrawEnrollmentRequestOutcome>

  /**
   * Withdraws one option of a `PENDING` request. Only an `UNTREATED` option can
   * be cancelled: `already-decided` means an admin already acted on it (or
   * another call cancelled it first). No enrollment is touched, because a
   * waiting option never wrote one.
   */
  cancelOption(id: string, option: EnrollmentRequestOptionKey): Promise<CancelEnrollmentRequestOptionOutcome>
}
