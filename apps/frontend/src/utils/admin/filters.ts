import {
  AdminRequestState,
  requestFilterProperties,
  RequestFiltersContextContent,
} from '../../contexts/admin/RequestFiltersContext'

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

export const buildUrlWithFilterParams = (url: string, filterContext: RequestFiltersContextContent) => {
  let newUrl = `${url}`

  for (const property of requestFilterProperties) {
    const propertyValue = filterContext[property]

    if (Array.isArray(propertyValue)) {
      newUrl += `&${property}=`
      propertyValue.forEach((value, idx) => {
        if (idx > 0) newUrl += ','
        newUrl += `${value}`
      })
    } else if (propertyValue) {
      newUrl += `&${property}=${propertyValue}`
    }
  }

  return newUrl
}
