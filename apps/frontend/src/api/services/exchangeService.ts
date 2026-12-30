import type { ClassInfo, CourseInfo, CreateRequestData } from '@/@types'
import { client } from '@/api/client'
import occurrenceService from '@/api/services/occurrenceService'

export type ExchangeRole = 'sent' | 'received'
export type ExchangeStatus = 'pending' | 'accepted' | 'canceled'
export type ExchangeOfferStatus = 'OPEN' | 'MATCHED' | 'CANCELLED' | 'EXPIRED'
export type ExchangeItemStatus = 'PENDING' | 'ACCEPTED' | 'CANCELLED' | 'INVALID'

export type ExchangeMovePreview = {
  courseInfo: CourseInfo
  destinationClass: ClassInfo
}

export type ExchangeMove = {
  userId: string
  userName: string
  course: string
  courseName: string
  fromClass: string
  toClass: string
  preview: ExchangeMovePreview | null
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
type OccurrenceClasses = Awaited<ReturnType<typeof occurrenceService.getClasses>>

const CACHE_TTL_MS = 5 * 60 * 1000
type CacheEntry<T> = { expiresAt: number; promise: Promise<T> }
const profileCache = new Map<string, CacheEntry<string>>()
const occurrenceCache = new Map<string, CacheEntry<OccurrenceClasses | null>>()

const readThroughCache = <T>(cache: Map<string, CacheEntry<T>>, key: string, load: () => Promise<T>): Promise<T> => {
  const cached = cache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.promise

  const promise = load()
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, promise })
  return promise
}

export type MyExchangePage = {
  data: MyExchange[]
  page: {
    current: number
    has_next: boolean
    has_previous: boolean
  }
  failedCount: number
}

const getClassInfo = (course: OccurrenceClasses | undefined, classId: number) =>
  course?.classes?.find(({ id }) => id === classId)

const toExchangeStatus = (exchange: MyExchangeDto): ExchangeStatus => {
  if (exchange.status === 'OPEN') return 'pending'
  if (exchange.status === 'CANCELLED' || exchange.status === 'EXPIRED' || exchange.cycle?.status === 'CANCELLED') {
    return 'canceled'
  }

  if (exchange.cycle?.status === 'ACCEPTED') return 'accepted'
  return 'pending'
}

const toMyExchange = async (exchange: MyExchangeDto): Promise<MyExchange> => {
  const cycle = exchange.status === 'OPEN' ? null : exchange.cycle
  const moves = cycle?.items.length
    ? cycle.items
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

  const getProfileName = (userId: string) =>
    readThroughCache(profileCache, userId, () =>
      client.v1
        .students({ nmec: userId })
        .get()
        .then(({ data, error }) => {
          if (error) throw error
          return data.name
        })
        .catch(() => {
          profileCache.delete(userId)
          return userId
        }),
    )

  const getOccurrence = (occurrence: { id: number; year: number }) => {
    const key = `${occurrence.id}:${occurrence.year}`
    return readThroughCache(occurrenceCache, key, () =>
      occurrenceService.getClasses(occurrence.id, occurrence.year).catch(() => {
        occurrenceCache.delete(key)
        return null
      }),
    )
  }

  const userIds = new Set([exchange.creatorId, ...moves.map((move) => move.userId)])
  const [profiles, occurrences] = await Promise.all([
    Promise.all(Array.from(userIds, async (userId) => [userId, await getProfileName(userId)] as const)),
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
    issuerName: profilesByUser.get(exchange.creatorId) ?? exchange.creatorId,
    cycleId: cycle?.id ?? null,
    createdAt: exchange.createdAt,
    offerStatus: exchange.status,
    status,
    accepted: status === 'accepted',
    canceled: status === 'canceled',
    message: exchange.message,
    items: cycle?.items.map(({ userId, status }) => ({ userId, status })) ?? [],
    moves: moves.map((move) => {
      const course = coursesByOccurrence.get(`${move.occurrenceId}:${move.occurrenceYear}`)
      const fromClassInfo = getClassInfo(course, move.fromClassId)
      const toClassInfo = getClassInfo(course, move.toClassId)

      return {
        userId: move.userId,
        userName: profilesByUser.get(move.userId) ?? move.userId,
        course: course?.acronym ?? `#${move.occurrenceId}`,
        courseName: course?.name ?? '',
        fromClass: fromClassInfo?.name ?? `Turma ${move.fromClassId}`,
        toClass: toClassInfo?.name ?? `Turma ${move.toClassId}`,
        preview: course && toClassInfo ? { courseInfo: course, destinationClass: toClassInfo } : null,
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
  const mapped = await Promise.allSettled(data.data.map((exchange) => toMyExchange(exchange)))

  return {
    data: mapped.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])),
    page: data.page,
    failedCount: mapped.filter((result) => result.status === 'rejected').length,
  }
}

export type CreateExchangeBody = Parameters<typeof client.v1.exchanges.post>[0]
export type CreateExchangeResult = NonNullable<Awaited<ReturnType<typeof client.v1.exchanges.post>>['data']>
export type DirectExchangeMoveInput = Extract<CreateExchangeBody, { type: 'DIRECT' }>['items'][number]
export type MarketplaceExchangeItem = Extract<CreateExchangeBody, { type: 'MARKETPLACE' }>['items'][number]

export const buildMarketplaceExchangeItem = (request: CreateRequestData): MarketplaceExchangeItem => {
  const { occurrenceId, occurrenceYear, fromClassId, toClassId } = request

  if (
    !Number.isInteger(occurrenceId) ||
    !Number.isInteger(occurrenceYear) ||
    !Number.isInteger(fromClassId) ||
    !Number.isInteger(toClassId)
  ) {
    throw new Error('Seleciona a turma de origem e a turma de destino em todas as unidades curriculares.')
  }

  return { occurrenceId, occurrenceYear, fromClassId, toClassId }
}

export const buildDirectExchangeItems = (requests: Iterable<CreateRequestData>): DirectExchangeMoveInput[] => {
  const entries = Array.from(requests)

  if (entries.length === 0) {
    throw new Error('Seleciona pelo menos uma unidade curricular para submeter a troca.')
  }

  const items: DirectExchangeMoveInput[] = []
  let targetUserId: string | null = null

  for (const request of entries) {
    const { occurrenceId, occurrenceYear, fromClassId, toClassId, other_student } = request
    const studentId = other_student?.userId?.trim()

    if (!studentId) {
      throw new Error('Seleciona um estudante válido para todas as unidades curriculares.')
    }

    if (!Number.isInteger(occurrenceId) || !Number.isInteger(occurrenceYear)) {
      throw new Error('Faltam dados da unidade curricular selecionada.')
    }

    if (!Number.isInteger(fromClassId) || !Number.isInteger(toClassId)) {
      throw new Error('Seleciona a turma de origem e a turma de destino em todas as unidades curriculares.')
    }

    if (fromClassId === toClassId) {
      throw new Error('A turma de origem e a turma de destino têm de ser diferentes.')
    }

    if (targetUserId === null) {
      targetUserId = studentId
    } else if (targetUserId !== studentId) {
      throw new Error('Uma troca direta tem de ser realizada com o mesmo estudante em todas as unidades curriculares.')
    }

    items.push(
      {
        occurrenceId,
        occurrenceYear,
        fromClassId,
        toClassId,
      },
      {
        userId: studentId,
        occurrenceId,
        occurrenceYear,
        fromClassId: toClassId,
        toClassId: fromClassId,
      },
    )
  }

  if (items.length < 2) {
    throw new Error('Uma troca direta tem de incluir os movimentos dos dois estudantes.')
  }

  return items
}

const createExchange = async (
  body: CreateExchangeBody,
  { replace = false }: { replace?: boolean } = {},
): Promise<CreateExchangeResult> => {
  const { data, error } = await client.v1.exchanges.post(body, {
    query: replace ? { replace: 'true' } : undefined,
  })

  if (error) throw error
  return data
}

const exchangeService = {
  getMyExchanges,
  createExchange,
}

export default exchangeService
