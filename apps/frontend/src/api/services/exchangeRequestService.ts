import { Key } from 'swr'
import { AdminRequestType, CreateRequestData, MarketplaceRequest } from '../../@types'
import api from '../backend'
import { client } from '../client'
import { readEdenError } from '../errors'
import { exchangeErrorToText } from '../../utils/error'

const isDirectExchange = (requests: IterableIterator<CreateRequestData>) => {
  for (const request of requests) {
    if (!request.other_student) return false
  }

  return true
}

const getRelatedExchanges = async (requests: Map<number, CreateRequestData>) => {
  const formData = new FormData()

  for (const request of requests.values()) {
    formData.append('exchangeChoices[]', JSON.stringify(request))
  }

  return fetch(`${api.BACKEND_URL}/exchange/related/`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
    body: formData,
  })
}

const submitExchangeRequest = async (
  requests: Map<number, CreateRequestData>,
  urgentMessage: string = '',
  replace: boolean = false,
) => {
  const formData = new FormData()

  for (const request of requests.values()) {
    formData.append('exchangeChoices[]', JSON.stringify(request))
  }

  if (urgentMessage !== '') formData.append('urgentMessage', urgentMessage)

  formData.append('replace', replace.toString())

  try {
    const res = await fetch(
      `${api.BACKEND_URL}/exchange/${isDirectExchange(requests.values()) ? 'direct/' : 'marketplace/'}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-CSRFToken': api.getCSRFToken(),
        },
        body: formData,
      },
    )
    return res
  } catch (error) {
    console.error(error)
    throw new Error('Network error')
  }
}

const retrieveMarketplaceRequest = async (url: string): Promise<MarketplaceRequest[]> => {
  return fetch(url, { credentials: 'include' })
    .then(async (res) => {
      const json = await res.json()
      return json
    })
    .catch((e) => {
      console.error(e)
      return []
    })
}

const retrieveRequestCardMetadata = async (courseUnitId: Key) => {
  return fetch(`${api.BACKEND_URL}/course_unit/${courseUnitId}/exchange/metadata`, { credentials: 'include' })
    .then(async (res) => {
      if (!res.ok) return []
      return await res.json()
    })
    .catch((e) => {
      console.error(e)
      return []
    })
}

const adminRejectExchangeRequest = async (requestType: AdminRequestType, id: number) => {
  return fetch(`${api.BACKEND_URL}/exchange/admin/request/${requestType}/${id}/reject/`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
  })
}

const adminAcceptExchangeRequest = async (requestType: AdminRequestType, id: number) => {
  return fetch(`${api.BACKEND_URL}/exchange/admin/request/${requestType}/${id}/accept/`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
  })
}

const adminMarkRequestAsAwaitingInformation = async (requestType: AdminRequestType, id: number) => {
  return fetch(`${api.BACKEND_URL}/exchange/admin/request/${requestType}/${id}/awaiting-information/`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
  })
}

const verifyExchangeRequest = async (token: string): Promise<boolean> => {
  token = atob(token)
  return fetch(`${api.BACKEND_URL}/exchange/verify/${token}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
  })
    .then(async (res) => {
      if (res.ok) {
        const json = await res.json()
        return json
      } else {
        return false
      }
    })
    .catch((e) => {
      console.error(e)
      return false
    })
}

const throwExchangeError = (error: unknown): never => {
  const body = readEdenError(error)
  throw new Error((body && exchangeErrorToText[body.code]) ?? 'Ocorreu um erro inesperado. Tenta novamente.')
}

/** Cancels the whole offer (creator or admin). Not for backing out of a claim: see `withdrawClaim`. */
const cancelOffer = async (id: string) => {
  const { data, error } = await client.v1.exchanges({ id }).delete()
  if (error) throwExchangeError(error)
  return data
}

/** Withdraws the claim on an offer, which reopens it. The claimer backs out, or the creator rejects the claim. */
const withdrawClaim = async (id: string) => {
  const { data, error } = await client.v1.exchanges({ id }).claim.delete()
  if (error) throwExchangeError(error)
  return data
}

/** Accepts the session user's side of the swap the offer produced. */
const acceptExchange = async (id: string) => {
  const { data, error } = await client.v1.exchanges({ id }).accept.post()
  if (error) throwExchangeError(error)
  return data
}

/** Claims a marketplace offer for the session user. */
const claimOffer = async (id: string) => {
  const { data, error } = await client.v1.exchanges({ id }).claim.post()
  if (error) throwExchangeError(error)
  return data
}

/** Rewrites the justification of an open urgent offer. Only its creator may do it. */
const updateMessage = async (id: string, message: string) => {
  const { data, error } = await client.v1.exchanges({ id }).message.put({ message })
  if (error) throwExchangeError(error)
  return data
}

/** Checks the swap against current enrollments. When `valid` is false, the backend has cancelled it. */
const revalidate = async (id: string) => {
  const { data, error } = await client.v1.exchanges({ id }).revalidate.post()
  if (error) throwExchangeError(error)
  return data
}

const addCourseExchangePeriod = async (startDate: Date, endDate: Date, selectedCourse: number) => {
  const formData = new FormData()
  formData.append('startDate', startDate.toISOString())
  formData.append('endDate', endDate.toISOString())
  return fetch(`${api.BACKEND_URL}/exchange/admin/course/${selectedCourse}/period/`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
    body: formData,
  })
}

const addCourseUnitExchangePeriod = async (startDate: Date, endDate: Date, selectedCourseUnit: number) => {
  const formData = new FormData()
  formData.append('startDate', startDate.toISOString())
  formData.append('endDate', endDate.toISOString())
  return fetch(`${api.BACKEND_URL}/exchange/admin/course_unit/${selectedCourseUnit}/period/`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
    body: formData,
  })
}

// shortcut: edit/delete send v1 UUID period ids to legacy <int:period_id> routes, which 404 on them;
// move all four to PUT/DELETE /v1/{courses,occurrences}/:id/periods/:periodId once #954 adds them.
const editCourseExchangePeriod = async (startDate: Date, endDate: Date, selectedCourse: number, periodId: string) => {
  const payload = {
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
  }

  return fetch(`${api.BACKEND_URL}/exchange/admin/course/${selectedCourse}/period/${periodId}/`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': api.getCSRFToken(),
    },
    body: JSON.stringify(payload),
  })
}

const editCourseUnitExchangePeriod = async (
  startDate: Date,
  endDate: Date,
  selectedCourseUnit: number,
  periodId: string,
) => {
  const payload = {
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
  }
  return fetch(`${api.BACKEND_URL}/exchange/admin/course_unit/${selectedCourseUnit}/period/${periodId}/`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
    body: JSON.stringify(payload),
  })
}

const deleteCourseExchangePeriod = async (selectedCourse: number, periodId: string) => {
  return fetch(`${api.BACKEND_URL}/exchange/admin/course/${selectedCourse}/period/${periodId}/`, {
    method: 'DELETE',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
  })
}

const deleteCourseUnitExchangePeriod = async (selectedCourseUnit: number, periodId: string) => {
  return fetch(`${api.BACKEND_URL}/exchange/admin/course_unit/${selectedCourseUnit}/period/${periodId}/`, {
    method: 'DELETE',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
  })
}

const exchangeRequestService = {
  submitExchangeRequest,
  retrieveMarketplaceRequest,
  retrieveRequestCardMetadata,
  adminRejectExchangeRequest,
  adminAcceptExchangeRequest,
  adminMarkRequestAsAwaitingInformation,
  verifyExchangeRequest,
  cancelOffer,
  withdrawClaim,
  acceptExchange,
  claimOffer,
  updateMessage,
  revalidate,
  isDirectExchange,
  addCourseExchangePeriod,
  addCourseUnitExchangePeriod,
  editCourseExchangePeriod,
  editCourseUnitExchangePeriod,
  deleteCourseExchangePeriod,
  deleteCourseUnitExchangePeriod,
  getRelatedExchanges,
}

export default exchangeRequestService
