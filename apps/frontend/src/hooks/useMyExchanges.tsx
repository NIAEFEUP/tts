import useSWRInfinite from 'swr/infinite'
import exchangeService, { ExchangeRole, MyExchangePage } from '../api/services/exchangeService'

const LIMIT = 10
type ExchangeKey = readonly ['v1/users/me/exchanges', ExchangeRole, number]

const fetchMyExchanges = ([, role, pageIndex]: ExchangeKey) =>
  exchangeService.getMyExchanges({ role, page: pageIndex + 1, limit: LIMIT })

export default (role: ExchangeRole | null) => {
  const getKey = (pageIndex: number, previousPage: MyExchangePage | null): ExchangeKey | null => {
    if (!role || (previousPage && !previousPage.page.has_next)) return null
    return ['v1/users/me/exchanges', role, pageIndex]
  }

  const { data, size, setSize, isLoading, isValidating, error, mutate } = useSWRInfinite<MyExchangePage, Error>(
    getKey,
    fetchMyExchanges,
  )

  const lastPage = data?.[data.length - 1]
  const failedCount = data?.reduce((total, page) => total + page.failedCount, 0) ?? 0

  return {
    requests: data?.flatMap((page) => page.data) ?? [],
    hasNext: lastPage?.page.has_next ?? false,
    error: error ?? (failedCount > 0 ? new Error(`${failedCount} pedido(s) não foi/foram carregado(s).`) : undefined),
    isLoading,
    size,
    isValidating,
    setSize,
    mutate,
  }
}
