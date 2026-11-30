import { client } from '@/api/client'
import type { MarketplaceRequest } from '@/@types'
import occurrenceService from '@/api/services/occurrenceService'

export type ExchangeRole = 'sent' | 'received'
export type ExchangeStatus = 'pending' | 'accepted' | 'canceled'

export type ExchangeMove = {
  userId: string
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
  createdAt: string
  status: ExchangeStatus
  accepted: boolean
  canceled: boolean
  message: string | null
  moves: ExchangeMove[]
}

type MyExchangeDto = NonNullable<Awaited<ReturnType<typeof client.v1.users.me.exchanges.get>>['data']>['data'][number]
type MarketplacePage = {
  data: MarketplaceRequest[]
  page: {
    has_next: boolean
  }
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

const toMyExchange = async (exchange: MyExchangeDto): Promise<MyExchange> => {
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

  const [profile, occurrences] = await Promise.all([
    client.v1.students({ nmec: exchange.creatorId }).get(),
    Promise.all(
      Array.from(
        occurrenceKeys,
        async ([key, occurrence]) => [key, await occurrenceService.getClasses(occurrence.id, occurrence.year)] as const,
      ),
    ),
  ])
  if (profile.error) throw profile.error

  const coursesByOccurrence = new Map(occurrences)
  const status = toExchangeStatus(exchange)

  return {
    id: exchange.id,
    type: exchange.type,
    issuerId: exchange.creatorId,
    issuerName: profile.data.name,
    createdAt: exchange.createdAt,
    status,
    accepted: status === 'accepted',
    canceled: status === 'canceled',
    message: exchange.message,
    moves: moves.map((move) => {
      const course = coursesByOccurrence.get(`${move.occurrenceId}:${move.occurrenceYear}`)
      if (!course) throw new Error(`Occurrence ${move.occurrenceId} was not loaded`)

      return {
        userId: move.userId,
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
}): Promise<MyExchange[]> => {
  const { data, error } = await client.v1.users.me.exchanges.get({
    query: { role, page, limit },
  })

  if (error) throw error
  return Promise.all(data.data.map(toMyExchange))
}

const getMarketplace = async (url: string): Promise<MarketplacePage> => {
  const response = await fetch(url, { credentials: 'include' })
  if (!response.ok) throw new Error(`Marketplace request failed (${response.status})`)
  return response.json()
}

const exchangeService = {
  getMyExchanges,
  getMarketplace,
}

export default exchangeService
