import useSWRInfinite from 'swr/infinite'
import { MarketplaceRequest } from '../@types'
import api from '../api/backend'
import exchangeService from '../api/services/exchangeService'
import useMyExchanges from './useMyExchanges'

const LIMIT = 10

/**
 * Hook to get the marketplace requests
 * @param courseUnitNameFilter - Set of course unit names to filter the requests by
 * @param typeFilter - Type of request
 * @param classesFilter - Set of dest classes to filter (hash of class-id,class_name_1,...,class_name_n)
 *
 */
export default (courseUnitNameFilter: Set<number>, requestType: string, classesFilter: Map<string, Set<string>>) => {
  const isMarketplace = requestType === 'all'
  const myExchanges = useMyExchanges(requestType === 'mine' ? 'sent' : requestType === 'received' ? 'received' : null)
  const classesFilterArray = Array.from(classesFilter, ([key, value]) => [key, Array.from(value)])
  const classesFilterBase64 = btoa(JSON.stringify(classesFilterArray))
  const filters = `courseUnitNameFilter=${Array.from(courseUnitNameFilter).join(',')}&classesFilter=${classesFilterBase64}`

  const getMarketplaceKey = (
    pageIndex: number,
    previousPage: Awaited<ReturnType<typeof exchangeService.getMarketplace>> | null,
  ) => {
    if (!isMarketplace || (previousPage && !previousPage.page.has_next)) return null
    const page = pageIndex === 0 ? '' : `page=${pageIndex + 1}&`
    return `${api.BACKEND_URL}/exchange/marketplace/?${page}limit=${LIMIT}&${filters}`
  }

  const {
    data: marketplacePages,
    size: marketplaceSize,
    setSize: setMarketplaceSize,
    isLoading: isMarketplaceLoading,
    isValidating: isMarketplaceValidating,
  } = useSWRInfinite<Awaited<ReturnType<typeof exchangeService.getMarketplace>>, Error>(
    getMarketplaceKey,
    exchangeService.getMarketplace,
  )

  const requests: Array<MarketplaceRequest | (typeof myExchanges.requests)[number]> = isMarketplace
    ? (marketplacePages?.flatMap(({ data }) => data) ?? [])
    : myExchanges.requests

  const lastMarketplacePage = marketplacePages?.[marketplacePages.length - 1]

  return {
    requests,
    hasNext: isMarketplace ? (lastMarketplacePage?.page.has_next ?? true) : myExchanges.hasNext,
    isLoading: isMarketplace ? isMarketplaceLoading : myExchanges.isLoading,
    size: isMarketplace ? marketplaceSize : myExchanges.size,
    isValidating: isMarketplace ? isMarketplaceValidating : myExchanges.isValidating,
    setSize: isMarketplace ? setMarketplaceSize : myExchanges.setSize,
  }
}
