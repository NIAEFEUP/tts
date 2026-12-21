import useSWRInfinite from 'swr/infinite'
import exchangeRequestService from '../api/services/exchangeRequestService'
import useMyExchanges from './useMyExchanges'

const MARKETPLACE_PAGE_SIZE = 10

type MarketplaceKey = readonly [
  'v1/exchanges',
  'MARKETPLACE',
  number,
  number,
  readonly number[],
  readonly (readonly [string, readonly string[]])[],
]

type LegacyPageData = {
  page?: {
    current: number
    has_next: boolean
    has_previous: boolean
  }
  data?: unknown[]
}

const normalizeCourseUnitIds = (courseUnitNameFilter: Set<number>): readonly number[] =>
  Array.from(courseUnitNameFilter).sort((a, b) => a - b)

const normalizeClassesFilter = (
  classesFilter: Map<string, Set<string>>,
): readonly (readonly [string, readonly string[]])[] =>
  Array.from(classesFilter, ([acronym, names]) => [acronym, Array.from(names).sort()] as const)
    .filter(([, names]) => names.length > 0)
    .sort(([a], [b]) => a.localeCompare(b))

const fetchRequests = (key: MarketplaceKey) => {
  const [, , page, limit, occurrenceIds, classesEntries] = key
  return exchangeRequestService.getMarketplace({
    page,
    limit,
    courseUnitNameFilter: occurrenceIds,
    classesFilter: new Map(classesEntries.map(([acronym, names]) => [acronym, new Set(names)])),
  })
}

/**
 * Hook to get the marketplace requests.
 * @param courseUnitNameFilter - Set of occurrence IDs to filter the requests by
 * @param requestType - Type of request ('all' | 'mine' | 'received')
 * @param classesFilter - Map of course unit acronym to set of class names to filter
 */
export default (courseUnitNameFilter: Set<number>, requestType: string, classesFilter: Map<string, Set<string>>) => {
  const myExchanges = useMyExchanges(requestType === 'mine' ? 'sent' : requestType === 'received' ? 'received' : null)

  const getKey = (pageIndex: number, previousPageData: LegacyPageData | null): MarketplaceKey | null => {
    if (requestType !== 'all') return null
    if (previousPageData?.page && !previousPageData.page.has_next) return null
    return [
      'v1/exchanges',
      'MARKETPLACE',
      pageIndex + 1,
      MARKETPLACE_PAGE_SIZE,
      normalizeCourseUnitIds(courseUnitNameFilter),
      normalizeClassesFilter(classesFilter),
    ] as const
  }

  const { data, size, setSize, isLoading, isValidating, error, mutate } = useSWRInfinite<any>(getKey, fetchRequests)

  const marketplaceRequests: any[] = data ? [].concat(...data.map((el) => el?.data ?? [])) : []
  const lastPage = data?.[data.length - 1]
  const isMarketplace = requestType === 'all'

  return {
    requests: isMarketplace ? marketplaceRequests : myExchanges.requests,
    hasNext: isMarketplace ? Boolean(lastPage?.page?.has_next) : myExchanges.hasNext,
    isLoading: isMarketplace ? isLoading : myExchanges.isLoading,
    size: isMarketplace ? size : myExchanges.size,
    isValidating: isMarketplace ? isValidating : myExchanges.isValidating,
    error: isMarketplace ? error : myExchanges.error,
    setSize: isMarketplace ? setSize : myExchanges.setSize,
    mutate: isMarketplace ? mutate : myExchanges.mutate,
  }
}
