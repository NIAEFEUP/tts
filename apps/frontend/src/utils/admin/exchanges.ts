import type { AdminExchangeView } from '../../api/services/adminExchangeView'

/** SWR key prefix shared by the admin exchange list and statistics hooks. */
export const ADMIN_EXCHANGES_SWR_KEY = 'v1/admin/exchanges'

/** Matches both the paginated list keys and the statistics key. */
export const isAdminExchangeKey = (key: unknown) => {
  if (typeof key === 'string') return key.startsWith(ADMIN_EXCHANGES_SWR_KEY)
  return Array.isArray(key) && key[0] === ADMIN_EXCHANGES_SWR_KEY
}

type DecidableCycle = Pick<AdminExchangeView, 'cycleStatus' | 'adminState'>

const hasDecidableAdminState = ({ adminState }: DecidableCycle) =>
  adminState === 'UNTREATED' || adminState === 'AWAITING_INFORMATION'

/**
 * Admin decisions target any live cycle, including one all participants have
 * already accepted (the backend still records the admin state on it).
 * Cancelled cycles and final admin states are closed.
 */
export const hasDecidableAdminCycle = (exchange: DecidableCycle) =>
  (exchange.cycleStatus === 'PENDING' || exchange.cycleStatus === 'ACCEPTED') && hasDecidableAdminState(exchange)

/** Revalidation only applies to a still-pending swap; accepted cycles reject it with `cycle-accepted`. */
export const canValidateAdminCycle = (exchange: DecidableCycle) =>
  exchange.cycleStatus === 'PENDING' && hasDecidableAdminState(exchange)
