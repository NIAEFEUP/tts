import { Key } from 'swr'
import { AdminRequestType, CreateRequestData, MarketplaceRequest } from '../../@types'
import api from '../backend'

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

  if (!isDirectExchange(requests.values()) && requests.values()[0]?.marketplace_id)
    formData.append('marketplace_id', requests.values()[0]?.marketplace_id)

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

const acceptDirectExchangeRequest = async (id: number) => {
  return fetch(`${api.BACKEND_URL}/exchange/direct/${id}`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
  })
}

const cancelMarketplaceRequest = async (id: number) => {
  return fetch(`${api.BACKEND_URL}/exchange/marketplace/${id}/cancel/`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'X-CSRFToken': api.getCSRFToken(),
    },
  })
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
  acceptDirectExchangeRequest,
  cancelMarketplaceRequest,
  isDirectExchange,
  revalidateExchangeRequest,
  getRelatedExchanges,
}

export default exchangeRequestService
