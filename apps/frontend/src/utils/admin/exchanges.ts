/** SWR key prefix shared by the admin exchange list and statistics hooks. */
export const ADMIN_EXCHANGES_SWR_KEY = 'v1/admin/exchanges'

/** Matches both the paginated list keys and the statistics key. */
export const isAdminExchangeKey = (key: unknown) => {
  if (typeof key === 'string') return key.startsWith(ADMIN_EXCHANGES_SWR_KEY)
  return Array.isArray(key) && key[0] === ADMIN_EXCHANGES_SWR_KEY
}
