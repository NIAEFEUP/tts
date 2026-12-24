import useSWR from 'swr'
import adminService, { type AdminExchangeStatistics } from '../../api/services/adminService'
import { ADMIN_EXCHANGES_SWR_KEY } from '../../utils/admin/exchanges'

export default () => {
  const { data, error, mutate, isValidating } = useSWR<AdminExchangeStatistics, Error>(
    [ADMIN_EXCHANGES_SWR_KEY, 'statistics'],
    adminService.getExchangeStatistics,
    { shouldRetryOnError: false },
  )

  return {
    adminStatistics: data ?? null,
    error: error ?? null,
    loading: !data && !error,
    isValidating,
    mutate,
  }
}
