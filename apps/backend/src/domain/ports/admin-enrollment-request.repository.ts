import type { EnrollmentRequest, EnrollmentRequestAdminState } from './enrollment-request.repository'
import type { ScheduleEnrollment } from './schedule-sync'

/**
 * Every admin review state, in display order. The validator, wire schemas,
 * repository and test fake all read this list, so adding a state starts here.
 */
export const ADMIN_ENROLLMENT_REQUEST_STATES: readonly EnrollmentRequestAdminState[] = [
  'UNTREATED',
  'TREATED',
  'REJECTED',
  'AWAITING_INFORMATION',
  'PARTIALLY_TREATED',
]

/**
 * Only these admin states can still be decided. TREATED is final: every option
 * was handled, whichever way, and the outcome lives in the request `status`.
 * PARTIALLY_TREATED still has options waiting for their own admin.
 */
export const DECIDABLE_ADMIN_STATES: readonly EnrollmentRequestAdminState[] = [
  'UNTREATED',
  'AWAITING_INFORMATION',
  'PARTIALLY_TREATED',
]

/** A request can still be decided while it is pending and its admin state is not final. */
export function isDecidableAdminEnrollmentRequest(request: Pick<EnrollmentRequest, 'status' | 'adminState'>): boolean {
  return request.status === 'PENDING' && DECIDABLE_ADMIN_STATES.includes(request.adminState)
}

/** An occurrence `(id, year)` pair. Sigarra reuses occurrence ids across years. */
export type AdminOccurrenceScope = {
  occurrenceId: number
  occurrenceYear: number
}

// The admin sees who made the request, so every request carries the student name.
// The student number is already in `userId`.
export type AdminEnrollmentRequest = EnrollmentRequest & { userName: string }

/**
 * A list row also says whether this admin can decide it now: `true` when at
 * least one of the options still waiting is in their scope. A request spanning
 * two admins' scopes is listed to both, and each one decides their own options.
 */
export type AdminEnrollmentRequestListItem = AdminEnrollmentRequest & { canDecide: boolean }

export type AdminEnrollmentRequestFilters = {
  page: number
  pageSize: number
  activeCourse?: number
  activeCurricularYear?: number
  activeStates?: EnrollmentRequestAdminState[]
}

export type AdminEnrollmentRequestPage = {
  requests: AdminEnrollmentRequestListItem[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export type AdminEnrollmentRequestDecision =
  | { kind: 'ok'; request: AdminEnrollmentRequest }
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'not-pending' }
  | { kind: 'occurrence-has-no-classes' }
  | { kind: 'schedule-classes-not-found'; missing: ScheduleEnrollment[] }
  | { kind: 'schedule-sync-failed'; message: string }

/**
 * Pre-flight result for a decision. Besides confirming the admin may act, it
 * gives the use-case the current request and the admin's scope, so it can plan
 * the per-option writes and initialize the student schedule only when needed.
 */
export type AdminEnrollmentDecisionTarget =
  | {
      kind: 'ok'
      userId: string
      request: AdminEnrollmentRequest
      /** `null` for a SUPERUSER, who can decide any occurrence. */
      scope: AdminOccurrenceScope[] | null
    }
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'not-pending' }

/** The decision of one option, as the use-case planned it. */
export type AdminEnrollmentOptionDecisionWrite = {
  occurrenceId: number
  occurrenceYear: number
  decision: 'accept' | 'reject'
  /** Classes to add on accept. The repository skips any the student already holds. */
  addClassIds: number[]
  /**
   * On accept, remove every enrollment of this occurrence. The repository
   * resolves its classes after the student lock, so a class added by a catalog
   * sync after planning cannot survive the drop.
   */
  dropOccurrence: boolean
}

/** The writes an accepted/rejected decision asks the repository to persist. */
export type AdminEnrollmentDecisionWrite = {
  adminUserId: string
  requestId: string
  /** Owner of the request, whose `Enrollment` rows are changed on accept. */
  userId: string
  /** One entry per option the admin decided; options already decided are skipped. */
  options: AdminEnrollmentOptionDecisionWrite[]
}

/**
 * Persistence contract for admin enrollment-request management. The application
 * use-case owns the rules (scope, state and what each option does); this port
 * only reads and writes rows. A decision is per option: an admin acts on the
 * occurrences in their scope and the request aggregates the outcome.
 */
export type AdminEnrollmentRequestRepository = {
  /**
   * @param canDecideAnywhere SUPERUSER access: list every request, not only the
   * ones touching an occurrence they manage.
   */
  findForAdmin(
    adminUserId: string,
    filters: AdminEnrollmentRequestFilters,
    canDecideAnywhere?: boolean,
  ): Promise<AdminEnrollmentRequestPage>

  /** A single request with every option, or `null` when no row matches. */
  findByIdForAdmin(id: string): Promise<AdminEnrollmentRequest | null>

  /** Occurrences `(id, year)` the admin may act on. */
  findScopeForAdmin(adminUserId: string): Promise<AdminOccurrenceScope[]>

  /**
   * Pre-flight checks before planning a decision: the request exists, the admin
   * still has a role and at least one waiting option in scope, and the request
   * is still decidable. The authoritative checks are repeated under the locks
   * in `applyDecision`.
   */
  resolveDecisionTarget(adminUserId: string, id: string): Promise<AdminEnrollmentDecisionTarget>

  /** Class ids of one occurrence, ordered by id. */
  findClassIds(occurrenceId: number, occurrenceYear: number): Promise<number[]>

  /**
   * Applies an already-decided outcome in one transaction after locking the
   * admin, the student and the request: re-checks the admin role, scope,
   * decidability and ownership; conditionally marks each still-undecided
   * option; writes the enrollments each option implies; stamps the schedule
   * marker when an acceptance changes an initialized schedule; and recomputes
   * the request state from its options. Returns `not-pending` when no option
   * was still waiting (another admin won the race).
   */
  applyDecision(write: AdminEnrollmentDecisionWrite): Promise<AdminEnrollmentRequestDecision>
}
