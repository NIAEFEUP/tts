import { useContext } from 'react'
import useSWR from 'swr'
import SessionContext from '@/contexts/SessionContext'
import ConfigContext from '@/contexts/ConfigContext'
import catalogService from '@/api/services/catalogService'

/** Course units a course offers this semester — `GET /v1/courses/:id/occurrences`. */
export default (courseId: number | null) => {
  const { signedIn, isSessionLoading } = useContext(SessionContext)
  const { activeTerm, isConfigLoading, configError, retryConfig } = useContext(ConfigContext)
  const year = activeTerm?.year
  const semester = activeTerm?.semester
  const key =
    signedIn && courseId && year !== undefined && semester !== undefined
      ? ['v1/courses', courseId, 'occurrences', year, semester]
      : null

  const { data, error, mutate, isValidating } = useSWR(
    key,
    ([, id, , requestYear, requestSemester]: [string, number, string, number, number]) =>
      catalogService.getCourseOccurrences({ courseId: id, year: requestYear, semester: requestSemester }),
    { revalidateIfStale: false, revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false },
  )

  return {
    courseUnits: data ?? null,
    error: error ?? configError ?? null,
    loading: isSessionLoading || isConfigLoading || Boolean(key && !data && !error),
    isValidating: isValidating || (configError !== null && isConfigLoading),
    mutate: configError ? retryConfig : mutate,
  }
}
