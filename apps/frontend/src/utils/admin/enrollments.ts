import type { ClassDescriptor, CourseInfo } from '../../@types'
import type { AdminEnrollmentView } from '../../api/services/adminEnrollmentView'

/** SWR key prefix of the admin enrollment request list. */
export const ADMIN_ENROLLMENTS_SWR_KEY = 'v1/admin/enrollment-requests'

export const isAdminEnrollmentKey = (key: unknown) => Array.isArray(key) && key[0] === ADMIN_ENROLLMENTS_SWR_KEY

/**
 * Mirrors the backend list's `canDecide`: true only while the request is
 * pending, in a decidable state, and a waiting option is inside this admin's
 * scope. The request-level state alone is not enough for a mixed-scope request.
 */
export const isDecidableEnrollment = ({
  status,
  adminState,
  canDecide,
}: Pick<AdminEnrollmentView, 'status' | 'adminState' | 'canDecide'>) =>
  canDecide &&
  status === 'PENDING' &&
  (adminState === 'UNTREATED' || adminState === 'AWAITING_INFORMATION' || adminState === 'PARTIALLY_TREATED')

/** Sigarra reuses occurrence ids across academic years, so the year is part of the identity. */
export const isSameOccurrence = (
  a: Pick<CourseInfo, 'id' | 'occurrenceYear'>,
  b: Pick<CourseInfo, 'id' | 'occurrenceYear'>,
) => a.id === b.id && a.occurrenceYear === b.occurrenceYear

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
    if (schedule?.some(({ classInfo, courseInfo }) => classInfo && courseInfo && isSameOccurrence(courseInfo, course)))
      return []

    const [firstClass] = [...(course.classes ?? [])].sort((a, b) => a.id - b.id)
    return firstClass ? [{ classInfo: firstClass, courseInfo: course }] : []
  })
