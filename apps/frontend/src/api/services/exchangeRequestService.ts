import { Key } from 'swr'
import { AdminRequestType, ClassInfo, CourseInfo, CreateRequestData, MarketplaceRequest } from '../../@types'
import api from '../backend'
import { client } from '../client'
import { edenErrorMessage, readEdenError } from '../errors'
import { exchangeErrorToText } from '../../utils/error'
import { getAcademicYear } from '../../utils'
import { toCourseInfoWithClasses } from './occurrenceService'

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

type MarketplaceResponse = NonNullable<Awaited<ReturnType<typeof client.v1.exchanges.get>>['data']>
export type MarketplaceOffer = MarketplaceResponse['data'][number]

type ExchangeMetadataResponse = NonNullable<
  Awaited<ReturnType<ReturnType<typeof client.v1.occurrences>['exchange-metadata']['get']>>['data']
>
export type ExchangeMetadata = CourseInfo & {
  classes: ClassInfo[]
  period: ExchangeMetadataResponse['period']
}

export type MarketplaceQueryParams = {
  page?: number
  limit?: number
  courseUnitNameFilter?: Set<number> | number[]
  classesFilter?: Map<string, Set<string>>
}

const encodeClassesFilter = (classesFilter?: Map<string, Set<string>>) => {
  if (!classesFilter || classesFilter.size === 0) return undefined
  const pairs = Array.from(classesFilter, ([acronym, classNames]) => [acronym, Array.from(classNames)] as const).filter(
    ([, classNames]) => classNames.length > 0,
  )
  return pairs.length > 0 ? btoa(JSON.stringify(pairs)) : undefined
}

const encodeCourseUnitFilter = (courseUnitNameFilter?: Set<number> | number[]) => {
  if (!courseUnitNameFilter) return undefined
  const ids = Array.from(courseUnitNameFilter)
  return ids.length > 0 ? ids.join(',') : undefined
}

const getMarketplace = async ({
  page = 1,
  limit = 10,
  courseUnitNameFilter,
  classesFilter,
}: MarketplaceQueryParams = {}): Promise<MarketplaceResponse> => {
  // Backend uses TypeBox `t.Transform(t.String())` on these query params, so
  // Eden types them as the decoded shapes (`number[]` / `Record<string, string[]>`),
  // whereas at runtime Treaty serializes query values directly onto the URL.
  const encodedCourseUnitFilter = encodeCourseUnitFilter(courseUnitNameFilter) as unknown as number[] | undefined
  const encodedClassesFilter = encodeClassesFilter(classesFilter) as unknown as Record<string, string[]> | undefined

  const { data, error } = await client.v1.exchanges.get({
    query: {
      type: 'MARKETPLACE',
      page,
      limit,
      courseUnitNameFilter: encodedCourseUnitFilter,
      classesFilter: encodedClassesFilter,
    },
  })

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar os pedidos do marketplace.'))
  return data
}

const getExchangeMetadata = async (occurrenceId: number, year = getAcademicYear()): Promise<ExchangeMetadata> => {
  const { data, error } = await client.v1.occurrences({ id: occurrenceId })['exchange-metadata'].get({
    query: { year },
  })

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar os metadados da unidade curricular.'))
  return {
    ...toCourseInfoWithClasses(data),
    period: data.period,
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
  getMarketplace,
  getExchangeMetadata,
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
  addCourseExchangePeriod,
  addCourseUnitExchangePeriod,
  editCourseExchangePeriod,
  editCourseUnitExchangePeriod,
  deleteCourseExchangePeriod,
  deleteCourseUnitExchangePeriod,
  revalidateExchangeRequest,
  getRelatedExchanges,
}

export default exchangeRequestService
