import type {
  AdminExchangeCycleSummary,
  AdminExchangeFilters,
  AdminExchangeListItem,
  AdminExchangePage,
  AdminExchangeStatistics,
  AdminMarketplaceFilters,
  AdminMarketplaceItem,
  AdminMarketplacePage,
} from '@/domain/ports/admin-exchange.repository'
import type {
  AdminValidationState,
  ExchangeCycle,
  ExchangeRequest,
  ExchangeType,
} from '@/domain/ports/exchange.repository'
import type { Db } from '@/infrastructure/database/prisma'

import { EXCHANGE_ITEM_COLUMNS, mapExchangeRequest } from './prisma-exchange.repository'

type ScopedOccurrence = {
  id: number
  year: number
  courseId: number
  courseUnitYear: number
}

type ScopedRequest = {
  request: ExchangeRequest
  creatorName: string
  occurrence: ScopedOccurrence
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

function emptyMarketplacePage(filters: AdminMarketplaceFilters): AdminMarketplacePage {
  return {
    offers: [],
    page: filters.page,
    pageSize: filters.pageSize,
    total: 0,
    totalPages: 0,
  }
}

function emptyStatistics(): AdminExchangeStatistics {
  return {
    total: 0,
    byType: { DIRECT: 0, MARKETPLACE: 0, URGENT: 0 } satisfies Record<ExchangeType, number>,
    byAdminState: {
      UNTREATED: 0,
      TREATED: 0,
      REJECTED: 0,
      AWAITING_INFORMATION: 0,
    } satisfies Record<AdminValidationState, number>,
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

/**
 * One scoped read feeds the list, statistics and marketplace views, so they
 * cannot disagree on what "in the admin's scope" means. Cycles are hydrated
 * here because `adminState` lives on them, not on the offer.
 */
async function loadScopedRequests(db: Db, adminUserId: string): Promise<ScopedRequest[] | null> {
  const occurrences = await scopedOccurrences(db, adminUserId)
  if (occurrences === null) return null

  const byKey = new Map(occurrences.map((occurrence) => [`${occurrence.id}:${occurrence.year}`, occurrence]))
  const scopedIds = [...new Set(occurrences.map((occurrence) => occurrence.id))]

  const rows = await db.orm.public.ExchangeRequest.where((request) => request.occurrenceId.in(scopedIds))
    .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
    .include('creator', (creator) => creator.select('id', 'name'))
    .include('cycles', (sources) =>
      sources.include('cycle', (cycle) => cycle.include('items', (items) => items.select(...EXCHANGE_ITEM_COLUMNS))),
    )
    .all()

  return rows.map((row) => {
    const request = mapExchangeRequest(row)
    const occurrence = byKey.get(`${request.occurrenceId}:${request.occurrenceYear}`)
    if (!occurrence) throw new Error(`Exchange request ${row.id} has no scoped occurrence`)

    return { request, creatorName: requireCreatorName(row), occurrence }
  })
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

function toAdminItem({ request, creatorName }: ScopedRequest): AdminExchangeListItem {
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

function toMarketplaceItem({ request, creatorName }: ScopedRequest): AdminMarketplaceItem {
  return {
    id: request.id,
    creatorId: request.creatorId,
    creatorName,
    targetUserId: request.targetUserId,
    status: request.status,
    adminState: request.cycle?.adminState ?? null,
    occurrenceId: request.occurrenceId,
    occurrenceYear: request.occurrenceYear,
    fromClassId: request.fromClassId,
    toClassId: request.toClassId,
    createdAt: request.createdAt,
  }
}

/**
 * Read side of the admin exchange surface. The port is complete, but this
 * adapter grows one method per commit: the three read views first, then the
 * decisions. `Repositories` narrows the type accordingly until every method
 * exists.
 */
export function createPrismaAdminExchangeRepository({ db }: { db: Db }) {
  return {
    async findForAdmin(adminUserId: string, filters: AdminExchangeFilters): Promise<AdminExchangePage> {
      const scoped = await loadScopedRequests(db, adminUserId)
      if (scoped === null) return emptyPage(filters)

      // adminState lives on the cycle, so it — and the active-state filter —
      // can only be checked after the live cycle has been hydrated.
      const matching = scoped.filter(({ request, occurrence }) => {
        if (filters.type !== undefined && request.type !== filters.type) return false
        if (filters.status !== undefined && request.status !== filters.status) return false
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

    async getStatisticsForAdmin(adminUserId: string): Promise<AdminExchangeStatistics> {
      const scoped = await loadScopedRequests(db, adminUserId)
      const stats = emptyStatistics()
      if (scoped === null) return stats

      for (const { request } of scoped) {
        stats.total++
        stats.byType[request.type]++
        if (request.cycle) stats.byAdminState[request.cycle.adminState]++
      }
      return stats
    },

    async findMarketplaceForAdmin(
      adminUserId: string,
      filters: AdminMarketplaceFilters,
    ): Promise<AdminMarketplacePage> {
      const scoped = await loadScopedRequests(db, adminUserId)
      if (scoped === null) return emptyMarketplacePage(filters)

      // The admin marketplace is the scoped counterpart of GET /exchanges:
      // MARKETPLACE offers only, with their current offer status and adminState.
      const matching = scoped.filter(({ request, occurrence }) => {
        if (request.type !== 'MARKETPLACE') return false
        if (filters.status !== undefined && request.status !== filters.status) return false
        if (filters.activeCourse !== undefined && occurrence.courseId !== filters.activeCourse) return false
        if (filters.activeCurricularYear !== undefined && occurrence.courseUnitYear !== filters.activeCurricularYear) {
          return false
        }

        const adminState = request.cycle?.adminState
        if (filters.activeStates?.length && (adminState === undefined || !filters.activeStates.includes(adminState))) {
          return false
        }
        return true
      })

      const total = matching.length
      const offset = (filters.page - 1) * filters.pageSize

      return {
        offers: matching.slice(offset, offset + filters.pageSize).map(toMarketplaceItem),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },
  }
}
