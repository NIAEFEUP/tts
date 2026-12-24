import { useMemo } from 'react'
import api from '../../api/backend'
import useSWR from 'swr'
import { RequestFiltersContextContent } from '../../contexts/admin/RequestFiltersContext'
import { buildUrlWithFilterParams } from '../../utils/admin/filters'

/**
 * Gets the exchanges that a student made not involving any other student.
 */
export default (filtersContext: RequestFiltersContextContent, pageIndex: number, pageSize: number) => {
  // `fetch` only rejects on network failures, so a non-2xx response is thrown here
  // for SWR to set `error` instead of treating the request as still loading
  const getEnrollments = async (url: string) => {
    const res = await fetch(url, {
      credentials: 'include',
    })

    if (!res.ok) {
      // The body often explains what went wrong, but it can fail as well
      const body = await res.text().catch(() => '')
      throw new Error(`Request failed: ${res.status} ${res.statusText}${body ? ` - ${body}` : ''}`)
    }

    return res.json()
  }

  const { data, error, mutate, isValidating } = useSWR(
    buildUrlWithFilterParams(
      `${api.BACKEND_URL}/course_unit/enrollment/?page=${pageIndex}&page_size=${pageSize}`,
      filtersContext,
    ),
    getEnrollments,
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
