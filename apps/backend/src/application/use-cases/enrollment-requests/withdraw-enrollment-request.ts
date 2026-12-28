import type { EnrollmentRequestRepository } from '@/domain/ports/enrollment-request.repository'
import { createGetEnrollmentRequest } from './get-enrollment-request'

export type WithdrawEnrollmentRequestResult =
  | { kind: 'ok' }
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'not-pending' }
  | { kind: 'partially-decided' }

/**
 * Withdraws a request by moving it to `CANCELLED`. Unknown ids are
 * `not-found`, someone else's request is `forbidden`, and only a `PENDING`
 * request whose options are all still waiting can be withdrawn as a whole.
 * `partially-decided` means an admin already decided an option: the route then
 * tells the student to cancel the remaining options one by one, because a
 * decision is final and the request is not really cancelled.
 */
export function createWithdrawEnrollmentRequest(deps: { enrollmentRequests: EnrollmentRequestRepository }) {
  const getEnrollmentRequest = createGetEnrollmentRequest(deps)

  return async function withdrawEnrollmentRequest(
    userId: string,
    requestId: string,
  ): Promise<WithdrawEnrollmentRequestResult> {
    const found = await getEnrollmentRequest(userId, requestId)
    if (found.kind !== 'ok') return found
    if (found.request.status !== 'PENDING') return { kind: 'not-pending' }

    // Conditional at the repository level too: the options are rechecked inside
    // the write transaction, so a decision that lands in between is not lost.
    const outcome = await deps.enrollmentRequests.withdraw(requestId)
    switch (outcome) {
      case 'withdrawn':
        return { kind: 'ok' }
      case 'not-pending':
        return { kind: 'not-pending' }
      case 'partially-decided':
        return { kind: 'partially-decided' }
    }
  }
}
