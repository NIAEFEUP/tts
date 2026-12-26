import { useMemo } from 'react'
import api from '../../api/backend'
import { fetchJson } from '../../api/fetcher'
import useSWR from 'swr'
import { RequestFiltersContextContent } from '../../contexts/admin/RequestFiltersContext'
import { buildUrlWithFilterParams } from '../../utils/admin/filters'

/**
 * Gets the exchanges that a student made not involving any other student.
 */
export default (filtersContext: RequestFiltersContextContent, pageIndex: number, pageSize: number) => {
  const { data, error, mutate, isValidating } = useSWR(
    buildUrlWithFilterParams(
      `${api.BACKEND_URL}/course_unit/enrollment/?page=${pageIndex}&page_size=${pageSize}`,
      filtersContext,
    ),
    fetchJson,
    { shouldRetryOnError: false },
  )

  const enrollments = useMemo(() => (data ? [].concat(...data['enrollments']) : null), [data])
  const totalPages = useMemo(() => (data ? data['total_pages'] : null), [data])

  return {
    enrollments,
    totalPages,
    error: error ?? null,
    loading: !data && !error,
    isValidating,
    mutate,
  }
}
