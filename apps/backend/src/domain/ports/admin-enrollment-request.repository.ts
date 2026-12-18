import type { EnrollmentRequest, EnrollmentRequestAdminState } from './enrollment-request.repository'
import type { ScheduleEnrollment } from './schedule-sync'

// The admin sees who made the request, so every request carries the student name.
// The student number is already in `userId`.
export type AdminEnrollmentRequest = EnrollmentRequest & { userName: string }

export type AdminEnrollmentRequestFilters = {
  page: number
  pageSize: number
  activeCourse?: number
  activeCurricularYear?: number
  activeStates?: EnrollmentRequestAdminState[]
}

export type AdminEnrollmentRequestPage = {
  requests: AdminEnrollmentRequest[]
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

export type AdminEnrollmentAcceptanceTarget =
  | { kind: 'ok'; userId: string }
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'not-pending' }

export type AdminEnrollmentRequestRepository = {
  findForAdmin(adminUserId: string, filters: AdminEnrollmentRequestFilters): Promise<AdminEnrollmentRequestPage>
  /**
   * Validates scope and decidability and returns the student whose schedule
   * the acceptance touches, so the caller can ensure their schedule is
   * initialized from Sigarra before applying the local change.
   */
  resolveAcceptanceTarget(adminUserId: string, id: string): Promise<AdminEnrollmentAcceptanceTarget>
  acceptForAdmin(adminUserId: string, id: string): Promise<AdminEnrollmentRequestDecision>
  rejectForAdmin(adminUserId: string, id: string): Promise<AdminEnrollmentRequestDecision>
}
