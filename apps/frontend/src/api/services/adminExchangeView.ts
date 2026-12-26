import type { ClassInfo, CourseInfo } from '@/@types'
import adminService, {
  type AdminExchangeListItem,
  type AdminExchangePage,
  type AdminExchangeState,
  type AdminExchangeType,
} from '@/api/services/adminService'
import occurrenceService from '@/api/services/occurrenceService'
import studentService from '@/api/services/studentService'

export type AdminExchangeCycleStatus = 'PENDING' | 'ACCEPTED' | 'CANCELLED'

export type AdminExchangeMove = {
  userId: string
  userName: string
  occurrenceId: number
  occurrenceYear: number
  course: CourseInfo | null
  fromClass: ClassInfo | null
  toClass: ClassInfo | null
}

export type AdminExchangeView = {
  id: string
  type: AdminExchangeType
  status: AdminExchangeListItem['status']
  creatorId: string
  creatorName: string
  targetUserId: string | null
  message: string | null
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  createdAt: string
  updatedAt: string
  adminState: AdminExchangeState | null
  cycleId: string | null
  cycleStatus: AdminExchangeCycleStatus | null
  lastValidatedAt: string | null
  moves: Array<AdminExchangeMove>
  /** The offer detail lookup failed; direct cards show the list move as a fallback. */
  detailUnavailable: boolean
}

export type AdminExchangePageView = {
  requests: Array<AdminExchangeView>
  page: number
  pageSize: number
  total: number
  totalPages: number
}

type RawMove = Pick<AdminExchangeMove, 'userId' | 'occurrenceId' | 'occurrenceYear'> & {
  fromClassId: number
  toClassId: number
  userName?: string
}

const CACHE_TTL_MS = 5 * 60 * 1000
type CacheEntry<T> = { expiresAt: number; promise: Promise<T> }

const occurrenceCache = new Map<string, CacheEntry<CourseInfo | null>>()
const profileCache = new Map<string, CacheEntry<string>>()

const readThroughCache = <T>(cache: Map<string, CacheEntry<T>>, key: string, load: () => Promise<T>): Promise<T> => {
  const cached = cache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.promise

  const promise = load()
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, promise })
  return promise
}

export const getOccurrence = (occurrenceId: number, occurrenceYear: number) => {
  const key = `${occurrenceId}:${occurrenceYear}`
  return readThroughCache(occurrenceCache, key, () =>
    occurrenceService.getClasses(occurrenceId, occurrenceYear).catch(() => {
      occurrenceCache.delete(key)
      return null
    }),
  )
}

const getProfileName = (nmec: string) =>
  readThroughCache(profileCache, nmec, () =>
    studentService
      .getProfile(nmec)
      .then((profile) => profile.name)
      .catch(() => {
        profileCache.delete(nmec)
        return nmec
      }),
  )

const toMove = async (move: RawMove): Promise<AdminExchangeMove> => {
  const course = await getOccurrence(move.occurrenceId, move.occurrenceYear)
  const fromClass = course?.classes?.find(({ id }) => id === move.fromClassId) ?? null
  const toClass = course?.classes?.find(({ id }) => id === move.toClassId) ?? null

  return {
    userId: move.userId,
    userName: move.userName ?? (await getProfileName(move.userId)),
    occurrenceId: move.occurrenceId,
    occurrenceYear: move.occurrenceYear,
    course,
    fromClass,
    toClass,
  }
}

const toOfferMove = (item: AdminExchangeListItem): RawMove => ({
  userId: item.creatorId,
  userName: item.creatorName,
  occurrenceId: item.occurrenceId,
  occurrenceYear: item.occurrenceYear,
  fromClassId: item.fromClassId,
  toClassId: item.toClassId,
})

const directMoves = async (
  item: AdminExchangeListItem,
): Promise<{ moves: Array<RawMove>; detailUnavailable: boolean }> => {
  try {
    const detail = await adminService.getExchangeOffer(item.id)
    if (!('cycle' in detail) || detail.cycle.items.length === 0) {
      return { moves: [toOfferMove(item)], detailUnavailable: true }
    }

    return {
      moves: detail.cycle.items.map((move) => ({
        userId: move.userId,
        userName: move.userId === item.creatorId ? item.creatorName : undefined,
        occurrenceId: move.occurrenceId,
        occurrenceYear: move.occurrenceYear,
        fromClassId: move.fromClassId,
        toClassId: move.toClassId,
      })),
      detailUnavailable: false,
    }
  } catch (error) {
    console.error(`Failed to load direct exchange ${item.id} details:`, error)
    return { moves: [toOfferMove(item)], detailUnavailable: true }
  }
}

const toAdminExchangeView = async (item: AdminExchangeListItem): Promise<AdminExchangeView> => {
  // A direct exchange can bundle several courses; the list item only carries
  // the creator's first move, so the detail route supplies the cycle items.
  const moveResult =
    item.type === 'DIRECT' ? await directMoves(item) : { moves: [toOfferMove(item)], detailUnavailable: false }
  const moves = await Promise.all(moveResult.moves.map(toMove))

  return {
    id: item.id,
    type: item.type,
    status: item.status,
    creatorId: item.creatorId,
    creatorName: item.creatorName,
    targetUserId: item.targetUserId,
    message: item.message,
    occurrenceId: item.occurrenceId,
    occurrenceYear: item.occurrenceYear,
    fromClassId: item.fromClassId,
    toClassId: item.toClassId,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    adminState: item.cycle?.adminState ?? null,
    cycleId: item.cycle?.id ?? null,
    cycleStatus: item.cycle?.status ?? null,
    lastValidatedAt: item.cycle?.lastValidatedAt ?? null,
    moves,
    detailUnavailable: moveResult.detailUnavailable,
  }
}

export type AdminExchangeRequestParams = {
  page: number
  pageSize: number
  activeCourse?: number
  activeCurricularYear?: number
  activeStates?: Array<AdminExchangeState>
}

export const getAdminExchangePage = async ({
  type,
  ...params
}: AdminExchangeRequestParams & { type: AdminExchangeType }): Promise<AdminExchangePageView> => {
  const page: AdminExchangePage =
    type === 'MARKETPLACE'
      ? await adminService.listMarketplaceExchanges(params)
      : await adminService.listExchanges({ ...params, type })

  return {
    ...page,
    requests: await Promise.all(page.requests.map(toAdminExchangeView)),
  }
}
