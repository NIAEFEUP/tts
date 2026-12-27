import { AdminRequestState } from '../../contexts/admin/RequestFiltersContext'

/** The admin-state values the v1 API expects, in the same order as `AdminRequestState`. */
export type ApiAdminState = 'UNTREATED' | 'TREATED' | 'REJECTED' | 'AWAITING_INFORMATION'

const adminStateToApi: Record<AdminRequestState, ApiAdminState> = {
  [AdminRequestState.ACCEPTED]: 'TREATED',
  [AdminRequestState.UNTREATED]: 'UNTREATED',
  [AdminRequestState.AWAITING]: 'AWAITING_INFORMATION',
  [AdminRequestState.TREATED]: 'TREATED',
  [AdminRequestState.REJECTED]: 'REJECTED',
}

/** Maps the UI's filter enum onto the wire values, dropping duplicates such as accepted/treated. */
export const adminStatesToApi = (states: Array<AdminRequestState>): Array<ApiAdminState> =>
  Array.from(new Set(states.map((state) => adminStateToApi[state])))
