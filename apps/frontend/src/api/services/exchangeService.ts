import { client } from '@/api/client'
import occurrenceService from '@/api/services/occurrenceService'

export type ExchangeRole = 'sent' | 'received'
export type ExchangeStatus = 'pending' | 'accepted' | 'canceled'
export type ExchangeOfferStatus = 'OPEN' | 'MATCHED' | 'CANCELLED' | 'EXPIRED'
export type ExchangeItemStatus = 'PENDING' | 'ACCEPTED' | 'CANCELLED' | 'INVALID'

export type ExchangeMove = {
  userId: string
  userName: string
  course: string
  courseName: string
  fromClass: string
  toClass: string
}

export type MyExchange = {
  id: string
  type: 'DIRECT' | 'MARKETPLACE' | 'URGENT'
  issuerId: string
  issuerName: string
  cycleId: string | null
  createdAt: string
  offerStatus: ExchangeOfferStatus
  status: ExchangeStatus
  accepted: boolean
  canceled: boolean
  message: string | null
  items: Array<{ userId: string; status: ExchangeItemStatus }>
  moves: ExchangeMove[]
}

type MyExchangeDto = NonNullable<Awaited<ReturnType<typeof client.v1.users.me.exchanges.get>>['data']>['data'][number]
export type MyExchangePage = {
  data: MyExchange[]
  page: {
    current: number
    has_next: boolean
    has_previous: boolean
  }
  failedCount: number
}

const getClassName = (course: Awaited<ReturnType<typeof occurrenceService.getClasses>>, classId: number) => {
  const foundClass = course.classes?.find(({ id }) => id === classId)
  if (!foundClass) throw new Error(`Class ${classId} was not found for occurrence ${course.id}`)
  return foundClass.name
}

const toExchangeStatus = (exchange: MyExchangeDto): ExchangeStatus => {
  if (exchange.status === 'CANCELLED' || exchange.status === 'EXPIRED' || exchange.cycle?.status === 'CANCELLED') {
    return 'canceled'
  }

  if (exchange.cycle?.status === 'ACCEPTED') return 'accepted'
  return 'pending'
}

const toMyExchange = async (
  exchange: MyExchangeDto,
  profileCache: Map<string, Promise<{ name: string }>>,
  occurrenceCache: Map<string, Promise<Awaited<ReturnType<typeof occurrenceService.getClasses>>>>,
): Promise<MyExchange> => {
  const moves = exchange.cycle?.items.length
    ? exchange.cycle.items
    : [
        {
          userId: exchange.creatorId,
          occurrenceId: exchange.occurrenceId,
          occurrenceYear: exchange.occurrenceYear,
          fromClassId: exchange.fromClassId,
          toClassId: exchange.toClassId,
        },
      ]

  const occurrenceKeys = new Map<string, { id: number; year: number }>()
  for (const move of moves) {
    occurrenceKeys.set(`${move.occurrenceId}:${move.occurrenceYear}`, {
      id: move.occurrenceId,
      year: move.occurrenceYear,
    })
  }

  const getProfile = (userId: string) => {
    const cached = profileCache.get(userId)
    if (cached) return cached

    const request = client.v1
      .students({ nmec: userId })
      .get()
      .then(({ data, error }) => {
        if (error) throw error
        return { name: data.name }
      })
    profileCache.set(userId, request)
    return request
  }

  const getOccurrence = (occurrence: { id: number; year: number }) => {
    const key = `${occurrence.id}:${occurrence.year}`
    const cached = occurrenceCache.get(key)
    if (cached) return cached

    const request = occurrenceService.getClasses(occurrence.id, occurrence.year)
    occurrenceCache.set(key, request)
    return request
  }

  const userIds = new Set([exchange.creatorId, ...moves.map((move) => move.userId)])
  const [profiles, occurrences] = await Promise.all([
    Promise.all(Array.from(userIds, async (userId) => [userId, await getProfile(userId)] as const)),
    Promise.all(
      Array.from(occurrenceKeys, async ([key, occurrence]) => [key, await getOccurrence(occurrence)] as const),
    ),
  ])

  const profilesByUser = new Map(profiles)
  const coursesByOccurrence = new Map(occurrences)
  const status = toExchangeStatus(exchange)

  return {
    id: exchange.id,
    type: exchange.type,
    issuerId: exchange.creatorId,
    issuerName: profilesByUser.get(exchange.creatorId)?.name ?? exchange.creatorId,
    cycleId: exchange.cycle?.id ?? null,
    createdAt: exchange.createdAt,
    offerStatus: exchange.status,
    status,
    accepted: status === 'accepted',
    canceled: status === 'canceled',
    message: exchange.message,
    items: exchange.cycle?.items.map(({ userId, status }) => ({ userId, status })) ?? [],
    moves: moves.map((move) => {
      const course = coursesByOccurrence.get(`${move.occurrenceId}:${move.occurrenceYear}`)
      if (!course) throw new Error(`Occurrence ${move.occurrenceId} was not loaded`)

      return {
        userId: move.userId,
        userName: profilesByUser.get(move.userId)?.name ?? move.userId,
        course: course.acronym,
        courseName: course.name,
        fromClass: getClassName(course, move.fromClassId),
        toClass: getClassName(course, move.toClassId),
      }
    }),
  }
}

const getMyExchanges = async ({
  role,
  page,
  limit,
}: {
  role: ExchangeRole
  page: number
  limit: number
}): Promise<MyExchangePage> => {
  const { data, error } = await client.v1.users.me.exchanges.get({
    query: { role, page, limit },
  })

  if (error) throw error
  const profileCache = new Map<string, Promise<{ name: string }>>()
  const occurrenceCache = new Map<string, Promise<Awaited<ReturnType<typeof occurrenceService.getClasses>>>>()
  const mapped = await Promise.allSettled(
    data.data.map((exchange) => toMyExchange(exchange, profileCache, occurrenceCache)),
  )

  return {
    data: mapped.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])),
    page: data.page,
    failedCount: mapped.filter((result) => result.status === 'rejected').length,
  }
}

const exchangeService = {
  getMyExchanges,
}

export default exchangeService
