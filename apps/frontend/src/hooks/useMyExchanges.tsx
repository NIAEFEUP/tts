import useSWRInfinite from 'swr/infinite'
import exchangeService, { ExchangeRole, MyExchange } from '../api/services/exchangeService'

const LIMIT = 10
type ExchangeKey = readonly ['v1/users/me/exchanges', ExchangeRole, number]

const fetchMyExchanges = ([, role, pageIndex]: ExchangeKey) =>
  exchangeService.getMyExchanges({ role, page: pageIndex + 1, limit: LIMIT })

export default (role: ExchangeRole | null) => {
  const getKey = (pageIndex: number, previousPage: MyExchange[] | null): ExchangeKey | null => {
    if (!role || (previousPage && previousPage.length < LIMIT)) return null
    return ['v1/users/me/exchanges', role, pageIndex]
  }

  const { data, size, setSize, isLoading, isValidating, mutate } = useSWRInfinite<MyExchange[], Error>(
    getKey,
    fetchMyExchanges,
  )

  const lastPage = data?.[data.length - 1]

  return {
    requests: data ? data.flat() : [],
    hasNext: lastPage === undefined || lastPage.length === LIMIT,
    isLoading,
    size,
    isValidating,
    setSize,
    mutate,
  }
}
