import type {
  EnrollmentRequestAdminState,
  EnrollmentRequestOption,
  EnrollmentRequestStatus,
} from '@/domain/ports/enrollment-request.repository'

/** Request-level state derived from the decisions of its options. */
export type EnrollmentRequestState = {
  status: EnrollmentRequestStatus
  adminState: EnrollmentRequestAdminState
}

/**
 * Aggregates the per-option decisions into the request state. This is the only
 * place that decides what a request looks like after a decision or a student
 * cancellation, so the admin accept/reject and the student cancel paths cannot
 * drift apart.
 *
 * `adminState` tracks progress, not the outcome: it is only final (`TREATED`)
 * once no option is left waiting. The outcome is carried by `status`:
 *
 * - any option still waiting (`UNTREATED`) -> `PENDING`;
 * - every option handled, all accepted -> `ACCEPTED`;
 * - every option handled, all rejected -> `REJECTED`;
 * - every option handled, accepted and rejected -> `PARTIALLY_ACCEPTED`;
 * - every option withdrawn by the student -> `CANCELLED`.
 *
 * Option states: the student may only withdraw `UNTREATED` options, so a
 * `CANCELLED` option is one the student removed before any admin acted on it.
 * It is ignored when computing the outcome, but it still counts as "not
 * waiting" when deciding whether the request is done.
 */
export function summariseEnrollmentRequest(
  options: Array<Pick<EnrollmentRequestOption, 'adminState'>>,
  currentAdminState: EnrollmentRequestAdminState,
): EnrollmentRequestState {
  const untreated = options.filter((option) => option.adminState === 'UNTREATED').length
  const treated = options.filter((option) => option.adminState === 'TREATED').length
  const rejected = options.filter((option) => option.adminState === 'REJECTED').length

  if (untreated > 0) {
    // Keep an explicit AWAITING_INFORMATION until an admin actually decides
    // something; legacy rows use it to park a request.
    let adminState: EnrollmentRequestAdminState = 'UNTREATED'
    if (treated + rejected > 0) adminState = 'PARTIALLY_TREATED'
    else if (currentAdminState === 'AWAITING_INFORMATION') adminState = 'AWAITING_INFORMATION'
    return { status: 'PENDING', adminState }
  }

  if (treated === 0 && rejected === 0) {
    // Every option was withdrawn before any admin decision.
    return { status: 'CANCELLED', adminState: currentAdminState }
  }

  const status: EnrollmentRequestStatus =
    treated === 0 ? 'REJECTED' : rejected === 0 ? 'ACCEPTED' : 'PARTIALLY_ACCEPTED'

  return { status, adminState: 'TREATED' }
}
