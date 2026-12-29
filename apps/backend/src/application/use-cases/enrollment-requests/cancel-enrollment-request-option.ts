import { isDecidableAdminEnrollmentRequest } from '@/domain/ports/admin-enrollment-request.repository'
import type { EnrollmentRequest, EnrollmentRequestRepository } from '@/domain/ports/enrollment-request.repository'
import { createGetEnrollmentRequest } from './get-enrollment-request'

export type CancelEnrollmentRequestOptionResult =
  | { kind: 'ok'; request: EnrollmentRequest }
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'not-pending' }
  | { kind: 'option-not-found' }
  | { kind: 'option-already-decided' }

/**
 * Withdraws one option of a request. The student may only cancel an option that
 * still waits for a decision: an accepted or rejected option is final, and the
 * answer is `option-already-decided` instead of silently changing an applied
 * enrollment. The request state is recomputed from its options.
 */
export function createCancelEnrollmentRequestOption(deps: { enrollmentRequests: EnrollmentRequestRepository }) {
  const getEnrollmentRequest = createGetEnrollmentRequest(deps)

  return async function cancelEnrollmentRequestOption(
    userId: string,
    requestId: string,
    occurrenceId: number,
    occurrenceYear: number,
  ): Promise<CancelEnrollmentRequestOptionResult> {
    const found = await getEnrollmentRequest(userId, requestId)
    if (found.kind !== 'ok') return found

    // A final or withdrawn request answers not-pending before the per-option
    // state is inspected, matching the repository's check inside the lock.
    if (!isDecidableAdminEnrollmentRequest(found.request)) return { kind: 'not-pending' }

    const option = found.request.options.find(
      (candidate) => candidate.occurrence.id === occurrenceId && candidate.occurrence.year === occurrenceYear,
    )
    if (!option) return { kind: 'option-not-found' }
    if (option.adminState !== 'UNTREATED') return { kind: 'option-already-decided' }

    // The repository rechecks the state inside the transaction, so a decision
    // that lands between this read and the write still wins.
    const outcome = await deps.enrollmentRequests.cancelOption(requestId, { occurrenceId, occurrenceYear })
    switch (outcome.kind) {
      case 'cancelled':
        return { kind: 'ok', request: outcome.request }
      case 'not-found':
        return { kind: 'not-found' }
      case 'not-pending':
        return { kind: 'not-pending' }
      case 'already-decided':
        return { kind: 'option-already-decided' }
    }
  }
}
