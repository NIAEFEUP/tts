import type {
  AdminExchangeCycleSummary,
  AdminExchangeFilters,
  AdminExchangeListItem,
  AdminExchangePage,
} from '@/domain/ports/admin-exchange.repository'
import type { ExchangeCycle, ExchangeRequest } from '@/domain/ports/exchange.repository'
import type { Db } from '@/infrastructure/database/prisma'

import { EXCHANGE_ITEM_COLUMNS, mapExchangeRequest } from './prisma-exchange.repository'

type ScopedOccurrence = {
  id: number
  year: number
  courseId: number
  courseUnitYear: number
}

type AdminRequestRow = {
  request: ExchangeRequest
  creatorName: string
}

function emptyPage(filters: AdminExchangeFilters): AdminExchangePage {
  return {
    requests: [],
    page: filters.page,
    pageSize: filters.pageSize,
    total: 0,
    totalPages: 0,
  }
}

/**
 * Only `AdminOccurrence` rows grant scope over an offer: course scope alone
 * says nothing about its occurrences. The id/year pair is the key, since
 * Sigarra reuses occurrence ids across academic years.
 */
async function scopedOccurrences(db: Db, adminUserId: string): Promise<ScopedOccurrence[] | null> {
  const links = await db.orm.public.AdminOccurrence.where({ userId: adminUserId }).all()
  if (links.length === 0) return null

  const keys = new Set(links.map((link) => `${link.occurrenceId}:${link.occurrenceYear}`))
  const occurrenceIds = [...new Set(links.map((link) => link.occurrenceId))]
  const rows = await db.orm.public.Occurrence.where((occurrence) => occurrence.id.in(occurrenceIds))
    .select('id', 'year', 'courseId', 'courseUnitId')
    .all()
  const occurrences = rows.filter((row) => keys.has(`${row.id}:${row.year}`))
  if (occurrences.length === 0) return null

  const unitIds = [...new Set(occurrences.map((occurrence) => occurrence.courseUnitId))]
  const units = await db.orm.public.CourseUnit.where((unit) => unit.id.in(unitIds))
    .select('id', 'courseUnitYear')
    .all()
  const unitsById = new Map(units.map((unit) => [unit.id, unit] as const))

  return occurrences.map((occurrence) => {
    const unit = unitsById.get(occurrence.courseUnitId)
    if (!unit) throw new Error(`Course unit ${occurrence.courseUnitId} not found`)

    return {
      id: occurrence.id,
      year: occurrence.year,
      courseId: occurrence.courseId,
      courseUnitYear: unit.courseUnitYear,
    }
  })
}

/** The creator is a required FK; a missing row is a broken invariant, not a nameless card. */
function requireCreatorName(row: { id: string; creator: { id: string; name: string } | null }): string {
  if (!row.creator) throw new Error(`Exchange request ${row.id} has no creator row`)
  return row.creator.name
}

function summarizeCycle(cycle: ExchangeCycle | null): AdminExchangeCycleSummary | null {
  if (cycle === null) return null

  return {
    id: cycle.id,
    status: cycle.status,
    adminState: cycle.adminState,
    origin: cycle.origin,
    itemCount: cycle.items.length,
    acceptedItemCount: cycle.items.filter((item) => item.status === 'ACCEPTED').length,
    invalidItemCount: cycle.items.filter((item) => item.status === 'INVALID').length,
    lastValidatedAt: cycle.lastValidatedAt,
    createdAt: cycle.createdAt,
    updatedAt: cycle.updatedAt,
  }
}

function toAdminItem({ request, creatorName }: AdminRequestRow): AdminExchangeListItem {
  return {
    id: request.id,
    creatorId: request.creatorId,
    creatorName,
    targetUserId: request.targetUserId,
    type: request.type,
    status: request.status,
    message: request.message,
    occurrenceId: request.occurrenceId,
    occurrenceYear: request.occurrenceYear,
    fromClassId: request.fromClassId,
    toClassId: request.toClassId,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    cycle: summarizeCycle(request.cycle),
  }
}

/**
 * Read side of the admin exchange surface. The port is complete, but this
 * adapter grows one method per commit: `findForAdmin` first, then statistics,
 * marketplace and the decisions. `Repositories` narrows the type accordingly
 * until every method exists.
 */
export function createPrismaAdminExchangeRepository({ db }: { db: Db }) {
  return {
    async findForAdmin(adminUserId: string, filters: AdminExchangeFilters): Promise<AdminExchangePage> {
      const occurrences = await scopedOccurrences(db, adminUserId)
      if (occurrences === null) return emptyPage(filters)

      const byKey = new Map(occurrences.map((occurrence) => [`${occurrence.id}:${occurrence.year}`, occurrence]))
      const scopedIds = [...new Set(occurrences.map((occurrence) => occurrence.id))]

      let query = db.orm.public.ExchangeRequest.where((request) => request.occurrenceId.in(scopedIds))
      if (filters.type !== undefined) query = query.where({ type: filters.type })
      if (filters.status !== undefined) query = query.where({ status: filters.status })

      const rows = await query
        .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
        .include('creator', (creator) => creator.select('id', 'name'))
        .include('cycles', (sources) =>
          sources.include('cycle', (cycle) =>
            cycle.include('items', (items) => items.select(...EXCHANGE_ITEM_COLUMNS)),
          ),
        )
        .all()

      const requests: AdminRequestRow[] = rows.map((row) => ({
        request: mapExchangeRequest(row),
        creatorName: requireCreatorName(row),
      }))

      // adminState lives on the cycle, so it — and the active-state filter —
      // can only be checked after the live cycle has been hydrated.
      const matching = requests.filter(({ request }) => {
        const occurrence = byKey.get(`${request.occurrenceId}:${request.occurrenceYear}`)
        if (!occurrence) return false
        if (filters.activeCourse !== undefined && occurrence.courseId !== filters.activeCourse) return false
        if (filters.activeCurricularYear !== undefined && occurrence.courseUnitYear !== filters.activeCurricularYear) {
          return false
        }

        const adminState = request.cycle?.adminState
        if (filters.adminState !== undefined && adminState !== filters.adminState) return false
        if (filters.activeStates?.length && (adminState === undefined || !filters.activeStates.includes(adminState))) {
          return false
        }
        return true
      })

      const total = matching.length
      const offset = (filters.page - 1) * filters.pageSize

      return {
        requests: matching.slice(offset, offset + filters.pageSize).map(toAdminItem),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },
  }
}
