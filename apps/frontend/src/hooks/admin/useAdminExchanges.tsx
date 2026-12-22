import useSWR from 'swr'
import {
  getAdminExchangePage,
  type AdminExchangePageView,
  type AdminExchangeView,
} from '../../api/services/adminExchangeView'
import type { AdminExchangeType } from '../../api/services/adminService'
import type { RequestFiltersContextContent } from '../../contexts/admin/RequestFiltersContext'
import { adminStatesToApi } from '../../utils/admin/filters'
import { ADMIN_EXCHANGES_SWR_KEY } from '../../utils/admin/exchanges'

export type AdminExchangeFilters = Pick<
  RequestFiltersContextContent,
  'activeCourse' | 'activeCurricularYear' | 'activeStates'
>

type Options = {
  type: AdminExchangeType
  filters: AdminExchangeFilters
  page: number
  pageSize: number
}

/**
 * One admin exchange list hook for the DIRECT, URGENT and MARKETPLACE tabs.
 * Filters travel as the v1 query params and the response is enriched with the
 * occurrence classes and student names the cards render.
 */
export default function useAdminExchanges({ type, filters, page, pageSize }: Options) {
  const activeStates = adminStatesToApi(filters.activeStates)
  const key = [
    ADMIN_EXCHANGES_SWR_KEY,
    type,
    page,
    pageSize,
    filters.activeCourse ?? null,
    filters.activeCurricularYear ?? null,
    activeStates.join(','),
  ] as const

  const { data, error, mutate, isValidating } = useSWR<AdminExchangePageView, Error>(
    key,
    () =>
      getAdminExchangePage({
        type,
        page,
        pageSize,
        activeCourse: filters.activeCourse,
        activeCurricularYear: filters.activeCurricularYear,
        activeStates,
      }),
    { shouldRetryOnError: false },
  )

  return {
    exchanges: data?.requests ?? ([] as Array<AdminExchangeView>),
    totalPages: data?.totalPages ?? null,
    hasData: data !== undefined,
    error: error ?? null,
    loading: !data && !error,
    isValidating,
    mutate,
  }
}
