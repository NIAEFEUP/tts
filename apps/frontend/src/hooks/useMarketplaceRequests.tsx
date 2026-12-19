import useSWRInfinite from 'swr/infinite'
import api from '../api/backend'
import exchangeRequestService from '../api/services/exchangeRequestService'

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

const getLegacyPath = (requestType: string) => {
  switch (requestType) {
    case 'mine':
      return 'student/exchange/sent'
    case 'received':
      return 'student/exchange/received'
    default:
      return null
  }
}

const buildLegacyQuery = (courseUnitNameFilter: Set<number>, classesFilter: Map<string, Set<string>>) => {
  const classesFilterArray = Array.from(classesFilter, ([key, value]) => [key, Array.from(value)])
  const classesFilterBase64 = btoa(JSON.stringify(classesFilterArray))
  return `courseUnitNameFilter=${Array.from(courseUnitNameFilter).join(',')}&classesFilter=${classesFilterBase64}`
}

const normalizeCourseUnitIds = (courseUnitNameFilter: Set<number>): readonly number[] =>
  Array.from(courseUnitNameFilter).sort((a, b) => a - b)

const normalizeClassesFilter = (
  classesFilter: Map<string, Set<string>>,
): readonly (readonly [string, readonly string[]])[] =>
  Array.from(classesFilter, ([acronym, names]) => [acronym, Array.from(names).sort()] as const)
    .filter(([, names]) => names.length > 0)
    .sort(([a], [b]) => a.localeCompare(b))

const fetchRequests = (key: MarketplaceKey | string) => {
  if (typeof key === 'string') {
    return exchangeRequestService.retrieveMarketplaceRequest(key)
  }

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
  const getKey = (pageIndex: number, previousPageData: LegacyPageData | null): MarketplaceKey | string | null => {
    if (previousPageData?.page && !previousPageData.page.has_next) return null

    if (requestType === 'all') {
      return [
        'v1/exchanges',
        'MARKETPLACE',
        pageIndex + 1,
        MARKETPLACE_PAGE_SIZE,
        normalizeCourseUnitIds(courseUnitNameFilter),
        normalizeClassesFilter(classesFilter),
      ] as const
    }

    const legacyPath = getLegacyPath(requestType)
    if (!legacyPath) return null

    const filters = buildLegacyQuery(courseUnitNameFilter, classesFilter)
    if (pageIndex === 0) return `${api.BACKEND_URL}/${legacyPath}/?limit=${MARKETPLACE_PAGE_SIZE}&${filters}`

    return `${api.BACKEND_URL}/${legacyPath}/?page=${pageIndex + 1}&limit=${MARKETPLACE_PAGE_SIZE}&${filters}`
  }

  // `any` keeps compatibility with ViewRequests/MineRequestCard/ReceivedRequestCard until #863 migrates them.
  const { data, size, setSize, isLoading, isValidating, error, mutate } = useSWRInfinite<any>(getKey, fetchRequests)

  const requests: any[] = data ? [].concat(...data.map((el) => el?.data ?? [])) : []
  const lastPage = data?.[data.length - 1]
  const hasNext = Boolean(lastPage?.page?.has_next)

  return {
    requests,
    hasNext,
    isLoading,
    size,
    isValidating,
    error,
    setSize,
    mutate,
  }
}
