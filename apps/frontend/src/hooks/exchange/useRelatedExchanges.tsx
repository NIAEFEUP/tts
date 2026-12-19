import useSWR from 'swr'
import { CreateRequestData } from '../../@types'
import exchangeRequestService, { DraftMove, MarketplaceOffer } from '../../api/services/exchangeRequestService'

const NO_OFFERS: MarketplaceOffer[] = []

/**
 * Finds marketplace offers that already satisfy a draft, so the student can take one
 * instead of creating a new request.
 */
export default (draft: CreateRequestData[], enabled: boolean) => {
  const moves = draft.map((request): DraftMove => ({
    occurrenceId: request.courseUnitId,
    acronym: request.courseUnitAcronym,
    fromClassId: request.classIdRequesterGoesFrom,
    toClassName: request.classNameRequesterGoesTo,
  }))

  const { data, error, isValidating } = useSWR(
    enabled ? (['v1/exchanges', 'reverse', moves] as const) : null,
    ([, , draftMoves]) => exchangeRequestService.getReverseOffers(draftMoves),
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false },
  )

  return {
    relatedExchanges: data ?? NO_OFFERS,
    error,
    loading: isValidating,
  }
}
