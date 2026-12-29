import useSWR from 'swr'
import { useContext, useMemo } from 'react'
import catalogService from '../api/services/catalogService'
import ConfigContext from '../contexts/ConfigContext'
import type { Major } from '../@types'

/**
 * Loads the course catalog (`GET /v1/courses`) once, only when `enabled` is
 * true (i.e. after the session resolves and the user is signed in). A `null`
 * SWR key disables the request entirely, so signed-out visitors never hit the
 * catalog and never see a 401.
 */
const useCourses = ({ enabled }: { enabled: boolean }) => {
  const { activeTerm, isConfigLoading, configError, retryConfig } = useContext(ConfigContext)
  const year = activeTerm?.year

  const { data, error, mutate, isValidating } = useSWR<Major[], Error>(
    enabled && year !== undefined ? ['v1/courses', year] : null,
    () => catalogService.listCourses({ year: year! }),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      // Let the user retry manually instead of auto-retrying, which would
      // fight the manual "Tentar novamente" button (a queued retry plus a
      // click would fire overlapping requests).
      shouldRetryOnError: false,
    },
  )

  const majors: Major[] = useMemo(() => data ?? [], [data])

  return {
    majors,
    error: error ?? configError ?? null,
    loading: enabled && (isConfigLoading || (activeTerm !== null && !data && !error)),
    isValidating: isValidating || (configError !== null && isConfigLoading),
    retry: configError ? retryConfig : mutate,
  }
}

export default useCourses
