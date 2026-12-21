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
  courseUnitNameFilter?: Set<number> | readonly number[]
  classesFilter?: Map<string, Set<string>>
}

const encodeClassesFilter = (classesFilter?: Map<string, Set<string>>) => {
  if (!classesFilter || classesFilter.size === 0) return undefined
  const pairs = Array.from(classesFilter, ([acronym, classNames]) => [acronym, Array.from(classNames)] as const).filter(
    ([, classNames]) => classNames.length > 0,
  )
  return pairs.length > 0 ? btoa(JSON.stringify(pairs)) : undefined
}

const encodeCourseUnitFilter = (courseUnitNameFilter?: Set<number> | readonly number[]) => {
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

export type DraftMove = {
  occurrenceId: number
  acronym: string
  fromClassId: number
  toClassName: string
}

/** Open marketplace offers that make the opposite move, from the newest page that has any. */
const getReverseOffers = async ({
  occurrenceId,
  acronym,
  fromClassId,
  toClassName,
}: DraftMove): Promise<MarketplaceOffer[]> => {
  for (let page = 1; ; page++) {
    const { data, page: pageInfo } = await getMarketplace({
      page,
      limit: 100,
      courseUnitNameFilter: [occurrenceId],
      classesFilter: new Map([[acronym, new Set([toClassName])]]),
    })
    const offers = data.filter((offer) => offer.toClassId === fromClassId)
    if (offers.length > 0 || !pageInfo.has_next) return offers
  }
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

const throwExchangeError = (error: unknown): never => {
  const body = readEdenError(error)
  throw new Error((body && exchangeErrorToText[body.code]) ?? 'Ocorreu um erro inesperado. Tenta novamente.')
}

export type VerifyResult = {
  verified: boolean
  expired: boolean
  /** The offer to revalidate. Only an expired link has one. */
  exchange_id?: string
  /** The swap the link was sent for, which the offer may no longer hold. */
  cycle_id?: string
}

/** Confirms the recipient's side of a swap with the token of their email link. Works without a session. */
const verifyToken = async (token: string): Promise<VerifyResult> => {
  const { error } = await client.v1.exchanges.verify.post({ token })
  if (!error) return { verified: true, expired: false }

  if (error.status === 410) {
    const { exchangeId, cycleId } = error.value
    return { verified: false, expired: true, exchange_id: exchangeId, cycle_id: cycleId }
  }

  switch (readEdenError(error)?.code) {
    // The recipient had already confirmed, e.g. by opening the link twice.
    case 'verification-token-used':
      return { verified: true, expired: false }
    case 'verification-token-not-found':
    case 'verification-cycle-unavailable':
      return { verified: false, expired: false }
    default:
      throw new Error('Não foi possível verificar a troca.')
  }
}

/** Cancels the whole offer (creator, admin, or the direct exchange recipient declining). Not for backing out of a claim: see `withdrawClaim`. */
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

/** Accepts the session user's side of the swap the offer produced, or only of `cycleId` when given. */
const acceptExchange = async (id: string, cycleId?: string) => {
  const { data, error } = await client.v1.exchanges({ id }).accept.post(undefined, { query: { cycleId } })
  if (error) throwExchangeError(error)
  return data
}

const updateExchangeMessage = async (id: string, message: string) => {
  const { data, error } = await client.v1.exchanges({ id }).message.put({ message })
  if (error) throwExchangeError(error)
  return data
}

/** Claims a marketplace offer for the session user. */
const claimOffer = async (id: string) => {
  const { data, error } = await client.v1.exchanges({ id }).claim.post()
  if (error) throwExchangeError(error)
  return data
}

/** Checks the swap against current enrollments. When `valid` is false, the backend has cancelled it. */
const revalidate = async (id: string, cycleId?: string) => {
  const { data, error } = await client.v1.exchanges({ id }).revalidate.post(undefined, { query: { cycleId } })
  if (error) throwExchangeError(error)
  return data
}

const exchangeRequestService = {
  submitExchangeRequest,
  getMarketplace,
  getReverseOffers,
  getExchangeMetadata,
  retrieveMarketplaceRequest,
  adminRejectExchangeRequest,
  adminAcceptExchangeRequest,
  adminMarkRequestAsAwaitingInformation,
  verifyToken,
  cancelOffer,
  withdrawClaim,
  acceptExchange,
  updateExchangeMessage,
  claimOffer,
  revalidate,
  isDirectExchange,
}

export default exchangeRequestService
