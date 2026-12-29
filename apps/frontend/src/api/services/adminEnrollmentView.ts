import type { CourseInfo } from '@/@types'
import { getOccurrence } from '@/api/services/adminExchangeView'
import adminService, {
  type AdminEnrollmentRequest,
  type AdminEnrollmentRequestListItem,
  type AdminEnrollmentRequestPage,
} from '@/api/services/adminService'

export type AdminEnrollmentView = Omit<AdminEnrollmentRequestListItem, 'options'> & {
  /** `course` is null when the occurrence lookup fails. */
  options: Array<AdminEnrollmentRequest['options'][number] & { course: CourseInfo | null }>
}

export type AdminEnrollmentPageView = Omit<AdminEnrollmentRequestPage, 'requests'> & {
  requests: Array<AdminEnrollmentView>
}

/** The list has no classes or course ids, which the schedule preview and the "Tratar" links need. */
export const getAdminEnrollmentPage = async (
  params: Parameters<typeof adminService.getEnrollmentRequests>[0],
): Promise<AdminEnrollmentPageView> => {
  const page = await adminService.getEnrollmentRequests(params)

  return {
    ...page,
    requests: await Promise.all(
      page.requests.map(async (request) => ({
        ...request,
        options: await Promise.all(
          request.options.map(async (option) => ({
            ...option,
            course: await getOccurrence(option.occurrence.id, option.occurrence.year),
          })),
        ),
      })),
    ),
  }
}
