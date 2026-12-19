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

const revalidateExchangeRequest = async (exchangeRequestId: number) => {
  return fetch(`${api.BACKEND_URL}/exchange/${exchangeRequestId}/revalidate/`, {
    method: 'POST',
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
  isDirectExchange,
  revalidateExchangeRequest,
  getRelatedExchanges,
}

export default exchangeRequestService
