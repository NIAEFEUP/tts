import { useContext } from 'react'
import useSWR from 'swr'
import SessionContext from '../contexts/SessionContext'
import ConfigContext from '../contexts/ConfigContext'
import occurrenceService from '../api/services/occurrenceService'

export default (occurrenceId: number, year?: number) => {
  const { signedIn } = useContext(SessionContext)
  const { activeTerm, isConfigLoading, configError, retryConfig } = useContext(ConfigContext)
  const usesConfigYear = year === undefined
  const classYear = year ?? activeTerm?.year
  const key =
    signedIn && occurrenceId && classYear !== undefined ? ['v1/occurrences', occurrenceId, 'classes', classYear] : null

  const { data, error, mutate, isValidating } = useSWR(
    key,
    ([, id, , requestYear]: [string, number, string, number]) => occurrenceService.getClasses(id, requestYear),
    { shouldRetryOnError: false },
  )

  const resolvedError = error ?? (usesConfigYear ? configError : null) ?? null
  const waitingForConfig = usesConfigYear && Boolean(occurrenceId) && isConfigLoading

  return {
    classes: data?.classes ?? null,
    error: resolvedError,
    loading: waitingForConfig || Boolean(key && !data && !resolvedError),
    isValidating: isValidating || (usesConfigYear && configError !== null && isConfigLoading),
    mutate: usesConfigYear && configError ? retryConfig : mutate,
  }
}
