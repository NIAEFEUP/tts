import { not, or } from '@prisma/orm-postgres/orm-client'

import type {
  ExchangeCycle,
  ExchangeItem,
  ExchangeRepository,
  ExchangeRequest,
  ExchangeRequestFilters,
} from '@/domain/ports/exchange.repository'
import type { Db } from '@/infrastructure/database/prisma'

type InstantLike = { epochMilliseconds: number }

type ExchangeItemRow = {
  userId: string
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  status: ExchangeItem['status']
  acceptedAt: InstantLike | null
}

type ExchangeCycleRow = {
  id: string
  status: ExchangeCycle['status']
  adminState: ExchangeCycle['adminState']
  origin: ExchangeCycle['origin']
  createdAt: InstantLike
  updatedAt: InstantLike
  items: ExchangeItemRow[]
}

type ExchangeRequestRow = {
  id: string
  creatorId: string
  targetUserId: string | null
  type: ExchangeRequest['type']
  status: ExchangeRequest['status']
  message: string | null
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  createdAt: InstantLike
  updatedAt: InstantLike
  /** The offer may have produced at most one cycle in the current model. */
  cycles: { cycle: ExchangeCycleRow | null }[]
}

const toDate = (instant: InstantLike) => new Date(instant.epochMilliseconds)

const toNullableDate = (instant: InstantLike | null) => (instant ? toDate(instant) : null)

function mapItem(row: ExchangeItemRow): ExchangeItem {
  return {
    userId: row.userId,
    occurrenceId: row.occurrenceId,
    occurrenceYear: row.occurrenceYear,
    fromClassId: row.fromClassId,
    toClassId: row.toClassId,
    status: row.status,
    acceptedAt: toNullableDate(row.acceptedAt),
  }
}

export function mapExchangeCycle(row: ExchangeCycleRow): ExchangeCycle {
  return {
    id: row.id,
    status: row.status,
    adminState: row.adminState,
    origin: row.origin,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
    items: row.items.map(mapItem),
  }
}

export function mapExchangeRequest(row: ExchangeRequestRow): ExchangeRequest {
  const cycle = row.cycles.find((source) => source.cycle !== null)?.cycle ?? null

  return {
    id: row.id,
    creatorId: row.creatorId,
    targetUserId: row.targetUserId,
    type: row.type,
    status: row.status,
    message: row.message,
    occurrenceId: row.occurrenceId,
    occurrenceYear: row.occurrenceYear,
    fromClassId: row.fromClassId,
    toClassId: row.toClassId,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
    cycle: cycle ? mapExchangeCycle(cycle) : null,
  }
}

/**
 * Ids of the classes an offer must not leave from under `fromClassNames`: every
 * class of a filtered acronym whose name is not in that acronym's list. Pure,
 * so the acronym → occurrence → class join is testable without a database.
 */
export function selectExcludedFromClassIds(
  fromClassNames: Record<string, string[]>,
  courseUnits: { id: number; acronym: string }[],
  occurrences: { id: number; year: number; courseUnitId: number }[],
  classes: { id: number; name: string; occurrenceId: number; occurrenceYear: number }[],
): number[] {
  const allowed = new Map(Object.entries(fromClassNames))
  const acronymByUnit = new Map(courseUnits.map((unit) => [unit.id, unit.acronym]))
  const acronymByOccurrence = new Map(
    occurrences.map((occurrence) => [
      `${occurrence.id}:${occurrence.year}`,
      acronymByUnit.get(occurrence.courseUnitId),
    ]),
  )

  return classes
    .filter((classRow) => {
      const acronym = acronymByOccurrence.get(`${classRow.occurrenceId}:${classRow.occurrenceYear}`)
      const names = acronym === undefined ? undefined : allowed.get(acronym)
      return names !== undefined && !names.includes(classRow.name)
    })
    .map((classRow) => classRow.id)
}

async function findExcludedFromClassIds(db: Db, fromClassNames: Record<string, string[]>) {
  const courseUnits = await db.orm.public.CourseUnit.where((unit) => unit.acronym.in(Object.keys(fromClassNames)))
    .select('id', 'acronym')
    .all()
  if (courseUnits.length === 0) return []

  const occurrences = await db.orm.public.Occurrence.where((occurrence) =>
    occurrence.courseUnitId.in(courseUnits.map((unit) => unit.id)),
  )
    .select('id', 'year', 'courseUnitId')
    .all()
  if (occurrences.length === 0) return []

  const classes = await db.orm.public.Class.where((classRow) =>
    classRow.occurrenceId.in([...new Set(occurrences.map((occurrence) => occurrence.id))]),
  )
    .select('id', 'name', 'occurrenceId', 'occurrenceYear')
    .all()

  return selectExcludedFromClassIds(fromClassNames, courseUnits, occurrences, classes)
}

export function createExchangeRepository({ db }: { db: Db }): ExchangeRepository {
  return {
    async findForUser(userId, filters: ExchangeRequestFilters) {
      let query = db.orm.public.ExchangeRequest

      if (filters.role === 'sent') query = query.where({ creatorId: userId })
      else if (filters.role === 'received') query = query.where({ targetUserId: userId })
      else query = query.where((request) => or(request.creatorId.eq(userId), request.targetUserId.eq(userId)))

      if (filters.status) query = query.where({ status: filters.status })
      if (filters.type) query = query.where({ type: filters.type })

      const rows = await query
        .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
        .limit(filters.limit + 1)
        .offset((filters.page - 1) * filters.limit)
        .include('cycles', (sources) =>
          sources.include('cycle', (cycle) =>
            cycle.include('items', (items) =>
              items.select(
                'userId',
                'occurrenceId',
                'occurrenceYear',
                'fromClassId',
                'toClassId',
                'status',
                'acceptedAt',
              ),
            ),
          ),
        )
        .all()

      const hasNext = rows.length > filters.limit
      const data = rows.slice(0, filters.limit).map(mapExchangeRequest)

      return {
        current: filters.page,
        hasNext,
        hasPrevious: filters.page > 1,
        data,
      }
    },

    async findMarketplace(filters) {
      let query = db.orm.public.ExchangeRequest.where({ type: 'MARKETPLACE', status: filters.status }).where(
        (request) => request.creatorId.neq(filters.viewerId),
      )

      if (filters.occurrenceId !== undefined) query = query.where({ occurrenceId: filters.occurrenceId })

      const occurrenceIds = filters.occurrenceIds ?? []
      if (occurrenceIds.length > 0) query = query.where((request) => request.occurrenceId.in(occurrenceIds))

      if (filters.fromClassNames && Object.keys(filters.fromClassNames).length > 0) {
        const excluded = await findExcludedFromClassIds(db, filters.fromClassNames)
        if (excluded.length > 0) query = query.where((request) => not(request.fromClassId.in(excluded)))
      }

      const rows = await query
        .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
        .limit(filters.limit + 1)
        .offset((filters.page - 1) * filters.limit)
        .include('creator', (creator) => creator.select('id', 'name'))
        .all()

      return {
        current: filters.page,
        hasNext: rows.length > filters.limit,
        hasPrevious: filters.page > 1,
        data: rows.slice(0, filters.limit).map((row) => ({
          id: row.id,
          // `creatorId` is a required FK, so the creator always exists; the
          // include is only typed nullable because it is a to-one branch.
          creator: { id: row.creatorId, name: row.creator?.name ?? '' },
          status: row.status,
          occurrenceId: row.occurrenceId,
          occurrenceYear: row.occurrenceYear,
          fromClassId: row.fromClassId,
          toClassId: row.toClassId,
          createdAt: toDate(row.createdAt),
        })),
      }
    },
  }
}
