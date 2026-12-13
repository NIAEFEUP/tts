import type {
  AdminEnrollmentRequest,
  AdminEnrollmentRequestListItem,
} from '@/domain/ports/admin-enrollment-request.repository'
import type { EnrollmentRequest, EnrollmentRequestOptionAdminState } from '@/domain/ports/enrollment-request.repository'

export type EnrollmentRequestOptionResponse = {
  occurrence: EnrollmentRequest['options'][number]['occurrence']
  enrolling: boolean
  /** How this option was decided: waiting, accepted, rejected or withdrawn. */
  adminState: EnrollmentRequestOptionAdminState
}

export type EnrollmentRequestResponse = {
  id: string
  status: EnrollmentRequest['status']
  adminState: EnrollmentRequest['adminState']
  createdAt: string
  updatedAt: string
  options: EnrollmentRequestOptionResponse[]
}

/** The admin sees the same options; the decision is per option for everyone. */
export type AdminEnrollmentRequestOptionResponse = EnrollmentRequestOptionResponse

export type AdminEnrollmentRequestResponse = Omit<EnrollmentRequestResponse, 'options'> & {
  userId: string
  userName: string
  options: AdminEnrollmentRequestOptionResponse[]
}

export type AdminEnrollmentRequestListItemResponse = AdminEnrollmentRequestResponse & {
  canDecide: boolean
}

/**
 * Projects a domain request onto the public response shape: drops `userId`
 * (the list is already scoped to the caller) and turns timestamps into the ISO
 * strings JSON carries. Options keep their `adminState` so both the student and
 * the admin can tell which occurrence was accepted, rejected or withdrawn.
 */
export function toEnrollmentRequestResponse(request: EnrollmentRequest): EnrollmentRequestResponse {
  return {
    id: request.id,
    status: request.status,
    adminState: request.adminState,
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
    options: request.options.map((option) => ({
      occurrence: {
        id: option.occurrence.id,
        year: option.occurrence.year,
        courseUnit: {
          id: option.occurrence.courseUnit.id,
          acronym: option.occurrence.courseUnit.acronym,
          name: option.occurrence.courseUnit.name,
          semester: option.occurrence.courseUnit.semester,
        },
      },
      enrolling: option.enrolling,
      adminState: option.adminState,
    })),
  }
}

/**
 * Admin projection: same shape as the student one, plus who made the request
 * (`userId` is the student number, `userName` the student name).
 */
export function toAdminEnrollmentRequestResponse(request: AdminEnrollmentRequest): AdminEnrollmentRequestResponse {
  return {
    ...toEnrollmentRequestResponse(request),
    userId: request.userId,
    userName: request.userName,
  }
}

/**
 * List projection: the admin shape plus `canDecide`, which is false when the
 * request is final or everything in this admin's scope was already decided.
 */
export function toAdminEnrollmentRequestListItemResponse(
  request: AdminEnrollmentRequestListItem,
): AdminEnrollmentRequestListItemResponse {
  return {
    ...toAdminEnrollmentRequestResponse(request),
    canDecide: request.canDecide,
  }
}
