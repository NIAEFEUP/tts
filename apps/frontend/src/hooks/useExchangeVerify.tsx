import useSWR from 'swr'
import exchangeRequestService from '../api/services/exchangeRequestService'

/**
 * This hook will send a request to the backend to verify the token. Opening the link is what
 * confirms the swap, so it is only sent again when the user asks to retry.
 */
export default (token: string) => {
  const { data, error, mutate, isValidating } = useSWR(
    token ? ['v1/exchanges/verify', token] : null,
    ([, linkToken]) => exchangeRequestService.verifyToken(linkToken),
    { revalidateIfStale: false, revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false },
  )

  return {
    verified: data?.verified ?? false,
    expired: data?.expired ?? false,
    exchange_id: data?.exchange_id,
    cycle_id: data?.cycle_id,
    error,
    loading: isValidating,
    mutate,
  }
}
