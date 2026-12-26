import type { ClassDescriptor } from '../../@types'
import type { AdminEnrollmentView } from '../../api/services/adminEnrollmentView'

/** SWR key prefix of the admin enrollment request list. */
export const ADMIN_ENROLLMENTS_SWR_KEY = 'v1/admin/enrollment-requests'

export const isAdminEnrollmentKey = (key: unknown) => Array.isArray(key) && key[0] === ADMIN_ENROLLMENTS_SWR_KEY

/** Same rule as the backend: anything else answers `enrollment-request-not-pending`. */
export const isDecidableEnrollment = ({ status, adminState }: Pick<AdminEnrollmentView, 'status' | 'adminState'>) =>
  status === 'PENDING' && (adminState === 'UNTREATED' || adminState === 'AWAITING_INFORMATION')

/**
 * The schedule changes that accepting the request makes, for `AdminPreviewSchedule`.
 * Mirrors the backend: enrolling picks the class with the lowest id, unless the
 * student already has a class of that occurrence. A drop carries no class, so the
 * preview only removes the course unit.
 */
export const enrollmentPreviewClasses = (
  options: AdminEnrollmentView['options'],
  schedule: Array<ClassDescriptor> | null,
): Array<ClassDescriptor> =>
  options.flatMap(({ course, enrolling }) => {
    if (!course) return []
    if (!enrolling) return [{ classInfo: null, courseInfo: course }]
    if (schedule?.some(({ classInfo, courseInfo }) => classInfo && courseInfo?.id === course.id)) return []

    const [firstClass] = [...(course.classes ?? [])].sort((a, b) => a.id - b.id)
    return firstClass ? [{ classInfo: firstClass, courseInfo: course }] : []
  })
