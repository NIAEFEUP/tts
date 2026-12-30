import { and, or } from '@prisma/orm-postgres/orm-client'
import { Temporal } from 'temporal-polyfill'

import type {
  AdminExchangeCycleSummary,
  AdminExchangeDecision,
  AdminExchangeDecisionTarget,
  AdminExchangeFilters,
  AdminExchangeListItem,
  AdminExchangePage,
  AdminExchangeStatistics,
  AdminMarketplaceFilters,
  AdminMarketplaceItem,
  AdminMarketplacePage,
  AdminUrgentAssignmentTarget,
} from '@/domain/ports/admin-exchange.repository'
import type {
  AdminValidationState,
  ExchangeCycle,
  ExchangeRequest,
  ExchangeType,
  RevalidatedInvalidItem,
} from '@/domain/ports/exchange.repository'
import type { Db } from '@/infrastructure/database/prisma'

import {
  EXCHANGE_ITEM_COLUMNS,
  loadCycle,
  loadOffer,
  lockLiveCycle,
  mapExchangeRequest,
} from './prisma-exchange.repository'

// Only these admin states can still be decided. TREATED and REJECTED are final;
// AWAITING_INFORMATION can be re-marked or moved to either final state.
const DECIDABLE_ADMIN_STATES: AdminValidationState[] = ['UNTREATED', 'AWAITING_INFORMATION']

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
    pending: 0,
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
type DbLike = Pick<Db, 'orm'>

async function scopedOccurrences(db: DbLike, adminUserId: string): Promise<ScopedOccurrence[] | null> {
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
async function loadScopedRequests(db: DbLike, adminUserId: string): Promise<ScopedRequest[] | null> {
  const occurrences = await scopedOccurrences(db, adminUserId)
  if (occurrences === null) return null

  const byKey = new Map(occurrences.map((occurrence) => [`${occurrence.id}:${occurrence.year}`, occurrence]))

  // Sigarra reuses occurrence ids across years, so scoping by id alone would
  // load offers from years the admin does not administer.
  const rows = await db.orm.public.ExchangeRequest.where((request) =>
    or(
      ...occurrences.map((occurrence) =>
        and(request.occurrenceId.eq(occurrence.id), request.occurrenceYear.eq(occurrence.year)),
      ),
    ),
  )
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
 * The admin decides the live cycle that belongs to the offer. The read before
 * the lock answers forbidden / not-decidable without taking a row lock.
 */
async function loadScopedDecisionTarget(
  db: DbLike,
  adminUserId: string,
  offerId: string,
): Promise<AdminExchangeDecisionTarget> {
  const offer = await loadOffer(db, offerId)
  if (!offer) return { kind: 'not-found' }

  const scoped = await scopedOccurrences(db, adminUserId)
  const scopedKeys = new Set((scoped ?? []).map((occurrence) => `${occurrence.id}:${occurrence.year}`))
  if (!scopedKeys.has(`${offer.occurrenceId}:${offer.occurrenceYear}`)) return { kind: 'forbidden' }
  if (
    offer.cycle !== null &&
    offer.cycle.items.some((item) => !scopedKeys.has(`${item.occurrenceId}:${item.occurrenceYear}`))
  ) {
    return { kind: 'forbidden' }
  }

  if (offer.cycle === null || offer.cycle.status === 'CANCELLED') return { kind: 'no-pending-cycle' }
  if (!DECIDABLE_ADMIN_STATES.includes(offer.cycle.adminState)) return { kind: 'not-decidable' }
  return {
    kind: 'ok',
    cycleId: offer.cycle.id,
    items: offer.cycle.items.map(({ userId, occurrenceId, occurrenceYear, fromClassId, toClassId }) => ({
      userId,
      occurrenceId,
      occurrenceYear,
      fromClassId,
      toClassId,
    })),
  }
}

async function lockAdminUser(db: DbLike, adminUserId: string): Promise<boolean> {
  const admin = await db.orm.public.User.where({ id: adminUserId }).forNoKeyUpdate().select('id', 'role').first()
  return admin !== null && (admin.role === 'ADMIN' || admin.role === 'SUPERUSER')
}

/**
 * Re-checks the decision target under the same locks the claim, cancel and
 * accept paths use, so a concurrent re-claim cannot make a decision land on a
 * swap the admin never saw.
 */
async function lockScopedDecisionCycle(
  db: DbLike,
  adminUserId: string,
  offerId: string,
  expectedCycleId: string,
): Promise<
  | { kind: 'not-found' | 'forbidden' | 'no-pending-cycle' | 'not-decidable' }
  | { kind: 'cycle-changed'; cycleId: string }
  | { kind: 'ok'; cycleId: string; fromState: AdminValidationState }
> {
  // Serialize with scope and role changes, which lock the target user row.
  if (!(await lockAdminUser(db, adminUserId))) return { kind: 'forbidden' }

  const offer = await db.orm.public.ExchangeRequest.where({ id: offerId })
    .forNoKeyUpdate()
    .select('id', 'occurrenceId', 'occurrenceYear')
    .first()
  if (!offer) return { kind: 'not-found' }

  const scoped = await scopedOccurrences(db, adminUserId)
  const scopedKeys = new Set((scoped ?? []).map((occurrence) => `${occurrence.id}:${occurrence.year}`))
  if (!scopedKeys.has(`${offer.occurrenceId}:${offer.occurrenceYear}`)) return { kind: 'forbidden' }

  const live = await lockLiveCycle(db, offer.id)
  if (!live) return { kind: 'no-pending-cycle' }
  const cycleItems = await db.orm.public.ExchangeItem.where({ cycleId: live.id })
    .select('occurrenceId', 'occurrenceYear')
    .all()
  if (cycleItems.some((item) => !scopedKeys.has(`${item.occurrenceId}:${item.occurrenceYear}`))) {
    return { kind: 'forbidden' }
  }
  if (live.id !== expectedCycleId) return { kind: 'cycle-changed', cycleId: live.id }

  const cycle = await db.orm.public.ExchangeCycle.where({ id: live.id }).select('status', 'adminState').first()
  if (!cycle || cycle.status === 'CANCELLED') return { kind: 'no-pending-cycle' }
  if (!DECIDABLE_ADMIN_STATES.includes(cycle.adminState)) return { kind: 'not-decidable' }
  return { kind: 'ok', cycleId: live.id, fromState: cycle.adminState }
}

function revalidatedInvalidItem(item: {
  userId: string
  occurrenceId: number
  occurrenceYear: number
}): RevalidatedInvalidItem {
  return {
    userId: item.userId,
    occurrenceId: item.occurrenceId,
    occurrenceYear: item.occurrenceYear,
    reason: 'Participant is no longer enrolled in the class they give up',
  }
}

/** State-only decisions never touch enrollments or item statuses. */
async function decideCycleAdminState(
  db: Db,
  adminUserId: string,
  offerId: string,
  adminState: AdminValidationState,
  expectedCycleId?: string,
): Promise<AdminExchangeDecision> {
  const target = await loadScopedDecisionTarget(db, adminUserId, offerId)
  if (target.kind !== 'ok') return target

  return db.transaction(async (tx): Promise<AdminExchangeDecision> => {
    const locked = await lockScopedDecisionCycle(tx, adminUserId, offerId, expectedCycleId ?? target.cycleId)
    if (locked.kind !== 'ok') return locked

    await tx.orm.public.ExchangeCycle.where({ id: locked.cycleId }).update({ adminState })
    await tx.orm.public.ExchangeCycleAdminAction.create({
      cycleId: locked.cycleId,
      adminId: adminUserId,
      fromState: locked.fromState,
      toState: adminState,
    })

    const cycle = await loadCycle(tx, locked.cycleId)
    if (!cycle) throw new Error(`Exchange cycle ${locked.cycleId} not found after the admin decision`)
    return { kind: 'ok', cycle }
  })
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

        const liveCycle = request.cycle && request.cycle.status !== 'CANCELLED' ? request.cycle : null
        if (request.cycle) stats.byAdminState[request.cycle.adminState]++

        const isPending =
          request.status !== 'CANCELLED' &&
          request.status !== 'EXPIRED' &&
          (liveCycle === null
            ? request.status === 'OPEN'
            : liveCycle.adminState === 'UNTREATED' || liveCycle.adminState === 'AWAITING_INFORMATION')
        if (isPending) stats.pending++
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

    async resolveDecisionTarget(adminUserId: string, offerId: string): Promise<AdminExchangeDecisionTarget> {
      return loadScopedDecisionTarget(db, adminUserId, offerId)
    },

    async acceptForAdmin(
      adminUserId: string,
      offerId: string,
      expectedCycleId?: string,
    ): Promise<AdminExchangeDecision> {
      const target = await loadScopedDecisionTarget(db, adminUserId, offerId)
      if (target.kind !== 'ok') return target

      return db.transaction(async (tx): Promise<AdminExchangeDecision> => {
        const cycleId = expectedCycleId ?? target.cycleId
        // Lock the admin and every participant up front, in id order. Schedule
        // refreshes and enrollment decisions lock the student's row before
        // touching enrollments, so taking it later could deadlock with them.
        const moves = await tx.orm.public.ExchangeItem.where({ cycleId }).select('userId').all()
        const participantIds = [...new Set(moves.map((move) => move.userId))]
        await tx.orm.public.User.where((user) => user.id.in([adminUserId, ...participantIds]))
          .orderBy((user) => user.id.asc())
          .forNoKeyUpdate()
          .select('id')
          .all()

        const locked = await lockScopedDecisionCycle(tx, adminUserId, offerId, cycleId)
        if (locked.kind !== 'ok') return locked

        const items = await tx.orm.public.ExchangeItem.where({ cycleId: locked.cycleId })
          .select('userId', 'occurrenceId', 'occurrenceYear', 'fromClassId', 'toClassId')
          .all()

        const invalidItems: RevalidatedInvalidItem[] = []
        for (const item of items) {
          const fromEnrollment = await tx.orm.public.Enrollment.where({
            userId: item.userId,
            classId: item.fromClassId,
          })
            .forNoKeyUpdate()
            .select('classId')
            .first()
          if (!fromEnrollment) invalidItems.push(revalidatedInvalidItem(item))
        }

        // Revalidation is all-or-nothing: any invalid move means no writes at all.
        if (invalidItems.length > 0) return { kind: 'invalid-items', items: invalidItems }

        for (const item of items) {
          const removed = await tx.orm.public.Enrollment.where({
            userId: item.userId,
            classId: item.fromClassId,
          }).deleteAndCount()
          if (removed !== 1) {
            throw new Error(`Expected to remove one enrollment for ${item.userId} in class ${item.fromClassId}`)
          }

          const existingTarget = await tx.orm.public.Enrollment.where({
            userId: item.userId,
            classId: item.toClassId,
          })
            .forNoKeyUpdate()
            .select('classId')
            .first()
          if (!existingTarget) {
            await tx.orm.public.Enrollment.create({ userId: item.userId, classId: item.toClassId })
          }
        }

        // Moving the marker makes an automatic refresh whose Sigarra fetch is
        // already in flight discard its older snapshot.
        const syncedAt = Temporal.Now.instant()
        for (const userId of participantIds) {
          await tx.orm.public.User.where({ id: userId }).update({ enrollmentsSyncedAt: syncedAt })
        }

        await tx.orm.public.ExchangeCycle.where({ id: locked.cycleId }).update({
          adminState: 'TREATED',
          lastValidatedAt: Temporal.Now.instant(),
        })
        await tx.orm.public.ExchangeCycleAdminAction.create({
          cycleId: locked.cycleId,
          adminId: adminUserId,
          fromState: locked.fromState,
          toState: 'TREATED',
        })

        const updated = await loadCycle(tx, locked.cycleId)
        if (!updated) throw new Error(`Exchange cycle ${locked.cycleId} not found after admin acceptance`)
        return { kind: 'ok', cycle: updated }
      })
    },

    async rejectForAdmin(
      adminUserId: string,
      offerId: string,
      expectedCycleId?: string,
    ): Promise<AdminExchangeDecision> {
      return decideCycleAdminState(db, adminUserId, offerId, 'REJECTED', expectedCycleId)
    },

    async markAwaitingInformationForAdmin(
      adminUserId: string,
      offerId: string,
      expectedCycleId?: string,
    ): Promise<AdminExchangeDecision> {
      return decideCycleAdminState(db, adminUserId, offerId, 'AWAITING_INFORMATION', expectedCycleId)
    },

    async resolveUrgentAssignmentTarget(adminUserId: string, offerId: string): Promise<AdminUrgentAssignmentTarget> {
      const offer = await loadOffer(db, offerId)
      if (!offer) return { kind: 'not-found' }

      const scoped = await scopedOccurrences(db, adminUserId)
      const scopeKey = `${offer.occurrenceId}:${offer.occurrenceYear}`
      // Scope first: an admin outside it cannot learn the offer's state.
      if (scoped === null || !scoped.some((occurrence) => `${occurrence.id}:${occurrence.year}` === scopeKey)) {
        return { kind: 'forbidden' }
      }

      if (offer.type !== 'URGENT') return { kind: 'not-urgent', offerType: offer.type }
      // A cancelled cycle does not block assigning the open offer again.
      if (offer.status === 'MATCHED' || (offer.cycle !== null && offer.cycle.status !== 'CANCELLED')) {
        return { kind: 'already-materialised' }
      }
      if (offer.status !== 'OPEN') return { kind: 'not-open', status: offer.status }
      return { kind: 'ok' }
    },
  }
}
