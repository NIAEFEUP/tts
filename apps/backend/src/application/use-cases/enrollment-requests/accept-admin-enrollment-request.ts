import type { EnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type {
  AdminEnrollmentRequestDecision,
  AdminEnrollmentRequestRepository,
} from '@/domain/ports/admin-enrollment-request.repository'

export type AcceptAdminEnrollmentRequest = (adminUserId: string, id: string) => Promise<AdminEnrollmentRequestDecision>

/**
 * Accepts an enrollment request after making sure the student's local schedule
 * is initialized. Applying acceptance to a never-loaded student would either
 * stamp their schedule as complete with only the requested change (hiding the
 * rest of their timetable) or leave it uninitialized for the next read to
 * overwrite. Syncing first means the request is applied on top of the full
 * Sigarra schedule and the marker stays truthful.
 */
export function createAcceptAdminEnrollmentRequest(deps: {
  adminEnrollmentRequests: Pick<AdminEnrollmentRequestRepository, 'resolveAcceptanceTarget' | 'acceptForAdmin'>
  ensureEnrollments: EnsureEnrollments
}): AcceptAdminEnrollmentRequest {
  return async (adminUserId, id) => {
    const target = await deps.adminEnrollmentRequests.resolveAcceptanceTarget(adminUserId, id)
    if (target.kind !== 'ok') return target

    const ensured = await deps.ensureEnrollments(target.userId)
    if (ensured.kind === 'missing-classes') {
      return { kind: 'schedule-classes-not-found', missing: ensured.missing }
    }
    if (ensured.kind === 'failed') return { kind: 'schedule-sync-failed', message: ensured.error.message }

    return deps.adminEnrollmentRequests.acceptForAdmin(adminUserId, id)
  }
}
