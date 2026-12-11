import { useContext } from 'react'
import useSWR from 'swr'
import scheduleService from '../api/services/scheduleService'
import SessionContext from '../contexts/SessionContext'

// The user id in the key keeps one account's cached schedule from showing up
// for the next one. Exported so mutations (schedule refresh) revalidate the
// exact key this hook reads.
export const scheduleKey = (username: string | undefined) => ['schedule', username] as const

export default () => {
  const { signedIn, user } = useContext(SessionContext)
  // `null` key: anonymous visitors make no request.
  const { data, error, mutate, isLoading, isValidating } = useSWR(
    signedIn ? scheduleKey(user?.username) : null,
    () => scheduleService.getMySchedule(),
    // Don't hammer a failing endpoint; /exchange has no error UI yet.
    { shouldRetryOnError: false },
  )

  return {
    schedule: data ?? null,
    error,
    loading: isLoading,
    isValidating,
    mutate,
  }
}
