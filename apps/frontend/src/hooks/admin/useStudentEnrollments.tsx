import useSWR from 'swr'
import { getAdminEnrollmentPage, type AdminEnrollmentPageView } from '../../api/services/adminEnrollmentView'
import type { RequestFiltersContextContent } from '../../contexts/admin/RequestFiltersContext'
import { ADMIN_ENROLLMENTS_SWR_KEY } from '../../utils/admin/enrollments'
import { adminStatesToApi } from '../../utils/admin/filters'

/**
 * Gets the enrollment requests in the admin's scope.
 */
export default (
  { activeCourse, activeCurricularYear, activeStates }: RequestFiltersContextContent,
  page: number,
  pageSize: number,
) => {
  const filters = { activeCourse, activeCurricularYear, activeStates: adminStatesToApi(activeStates) }

  const { data, error, mutate, isValidating } = useSWR<AdminEnrollmentPageView, Error>(
    [ADMIN_ENROLLMENTS_SWR_KEY, page, pageSize, filters],
    () => getAdminEnrollmentPage({ page, pageSize, ...filters }),
    { shouldRetryOnError: false },
  )

  return {
    enrollments: data?.requests ?? null,
    totalPages: data?.totalPages ?? null,
    error: error ?? null,
    loading: !data && !error,
    isValidating,
    mutate,
  }
}
