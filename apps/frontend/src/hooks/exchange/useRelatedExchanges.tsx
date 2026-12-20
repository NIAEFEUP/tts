import useSWR from 'swr'
import { CreateRequestData } from '../../@types'
import exchangeRequestService, { DraftMove, MarketplaceOffer } from '../../api/services/exchangeRequestService'

const NO_OFFERS: MarketplaceOffer[] = []

/**
 * Finds marketplace offers that already satisfy a draft, so the student can take one
 * instead of creating a new request. An offer moves a single course, so only a draft
 * with one course can be fully satisfied.
 */
export default (draft: CreateRequestData[], enabled: boolean) => {
  const [request] = draft
  const move: DraftMove | null =
    enabled && draft.length === 1
      ? {
          occurrenceId: request.courseUnitId,
          acronym: request.courseUnitAcronym,
          fromClassId: request.classIdRequesterGoesFrom,
          toClassName: request.classNameRequesterGoesTo,
        }
      : null

  const { data, error, isValidating } = useSWR(
    move ? (['v1/exchanges', 'reverse', move] as const) : null,
    ([, , draftMove]) => exchangeRequestService.getReverseOffers(draftMove),
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false },
  )

  return {
    relatedExchanges: data ?? NO_OFFERS,
    error,
    loading: isValidating,
  }
}
