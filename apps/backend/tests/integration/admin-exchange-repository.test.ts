import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import type { AdminExchangeFilters, AdminExchangePage } from '@/domain/ports/admin-exchange.repository'
import type {
  AdminValidationState,
  ExchangeCycleStatus,
  ExchangeItemStatus,
  ExchangeOfferStatus,
  ExchangeType,
} from '@/domain/ports/exchange.repository'
import { db } from '@/infrastructure/database/prisma'
import { createPrismaAdminExchangeRepository } from '@/infrastructure/database/repositories/prisma-admin-exchange.repository'

import {
  createTestUsers,
  deleteTestUsers,
  describeDb,
  listClasses,
  listOccurrenceDetails,
  type ClassRow,
  type OccurrenceDetails,
} from './support/db-test-utils'

// Exercises the real Prisma implementation of `findForAdmin`: occurrence scope,
// creator names, cycle summaries, the §10 filters and stable pagination.
// Needs a seeded PostgreSQL database; run with `bun run test:db`.
const ADMIN_ID = '900500001'
const CREATOR_ID = '900500002'
const OTHER_STUDENT_ID = '900500003'
const TARGET_ID = '900500004'
const TEST_USER_IDS = [ADMIN_ID, CREATOR_ID, OTHER_STUDENT_ID, TARGET_ID]

type CycleInput = {
  status?: ExchangeCycleStatus
  adminState?: AdminValidationState
  itemStatuses?: [ExchangeItemStatus, ExchangeItemStatus]
}

type OfferInput = {
  id: string
  creatorId?: string
  type?: ExchangeType
  status?: ExchangeOfferStatus
  createdAt?: string
  occurrence: OccurrenceDetails
  fromClassId: number
  toClassId: number
  cycle?: CycleInput
}

describeDb('admin exchange repository against the database', () => {
  const repository = createPrismaAdminExchangeRepository({ db })
  let primaryOccurrence: OccurrenceDetails
  let secondOccurrence: OccurrenceDetails
  let outOfScopeOccurrence: OccurrenceDetails
  let primaryClasses: ClassRow[]
  let secondClasses: ClassRow[]
  let outOfScopeClasses: ClassRow[]

  const required = <T>(candidate: T | undefined, message: string): T => {
    if (candidate === undefined) throw new Error(message)
    return candidate
  }

  const filters = (overrides: Partial<AdminExchangeFilters> = {}): AdminExchangeFilters => ({
    page: 1,
    pageSize: 10,
    ...overrides,
  })

  const idsOf = (page: AdminExchangePage) => page.requests.map((request) => request.id)

  async function deleteTestOffers(): Promise<void> {
    const requests = await db.orm.public.ExchangeRequest.where((request) => request.creatorId.in(TEST_USER_IDS))
      .select('id')
      .all()
    const requestIds = requests.map((request) => request.id)
    if (requestIds.length === 0) return

    const sources = await db.orm.public.ExchangeCycleSource.where((source) => source.requestId.in(requestIds))
      .select('cycleId')
      .all()
    const cycleIds = [...new Set(sources.map((source) => source.cycleId))]

    await db.orm.public.ExchangeCycleSource.where((source) => source.requestId.in(requestIds)).deleteAll()
    if (cycleIds.length > 0) {
      await db.orm.public.ExchangeItem.where((item) => item.cycleId.in(cycleIds)).deleteAll()
      await db.orm.public.ExchangeParticipant.where((participant) => participant.cycleId.in(cycleIds)).deleteAll()
      await db.orm.public.ExchangeCycle.where((cycle) => cycle.id.in(cycleIds)).deleteAll()
    }
    await db.orm.public.ExchangeRequest.where((request) => request.id.in(requestIds)).deleteAll()
  }

  beforeAll(async () => {
    const occurrences = await listOccurrenceDetails()
    const classes = await listClasses()

    const classesByOccurrence = new Map<string, ClassRow[]>()
    for (const classRow of classes) {
      const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
      const assigned = classesByOccurrence.get(key)
      if (assigned) assigned.push(classRow)
      else classesByOccurrence.set(key, [classRow])
    }
    const classesOf = (occurrence: OccurrenceDetails) =>
      classesByOccurrence.get(`${occurrence.id}:${occurrence.year}`) ?? []

    // Seeded offers would otherwise appear in the scoped list and make the
    // expected ids depend on demo data. Pick clean occurrences instead.
    const offerRows = await db.orm.public.ExchangeRequest.select('occurrenceId').all()
    const offeredOccurrences = new Set(offerRows.map((row) => row.occurrenceId))
    const clean = (occurrence: OccurrenceDetails) => !offeredOccurrences.has(occurrence.id)

    primaryOccurrence = required(
      occurrences.find((occurrence) => clean(occurrence) && classesOf(occurrence).length >= 2),
      'Seed a demo occurrence with two classes and no offers',
    )
    secondOccurrence = required(
      occurrences.find(
        (occurrence) =>
          clean(occurrence) &&
          occurrence.id !== primaryOccurrence.id &&
          occurrence.courseId !== primaryOccurrence.courseId &&
          occurrence.courseUnitYear !== primaryOccurrence.courseUnitYear &&
          classesOf(occurrence).length >= 1,
      ),
      'Seed a second clean occurrence in another course and curricular year',
    )
    outOfScopeOccurrence = required(
      occurrences.find(
        (occurrence) =>
          clean(occurrence) &&
          ![primaryOccurrence.id, secondOccurrence.id].includes(occurrence.id) &&
          classesOf(occurrence).length >= 1,
      ),
      'Seed a third clean occurrence with a class',
    )

    primaryClasses = classesOf(primaryOccurrence)
    secondClasses = classesOf(secondOccurrence)
    outOfScopeClasses = classesOf(outOfScopeOccurrence)
  })

  beforeEach(async () => {
    await deleteTestOffers()
    await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).deleteAll()
    await deleteTestUsers(TEST_USER_IDS)

    await createTestUsers([
      { id: ADMIN_ID, name: 'Admin Test' },
      { id: CREATOR_ID, name: 'Creator Test' },
      { id: OTHER_STUDENT_ID, name: 'Other Student Test' },
      { id: TARGET_ID, name: 'Target Test' },
    ])
    await db.orm.public.AdminOccurrence.createAll(
      [primaryOccurrence, secondOccurrence].map((occurrence) => ({
        userId: ADMIN_ID,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
      })),
    )
  })

  afterAll(async () => {
    await deleteTestOffers()
    await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).deleteAll()
    await deleteTestUsers(TEST_USER_IDS)
  })

  async function addOffer({
    id,
    creatorId = CREATOR_ID,
    type = 'MARKETPLACE',
    status = 'OPEN',
    createdAt = '2026-01-01T00:00:00Z',
    occurrence,
    fromClassId,
    toClassId,
    cycle,
  }: OfferInput): Promise<void> {
    const targetUserId = cycle ? TARGET_ID : null
    await db.orm.public.ExchangeRequest.create({
      id,
      creatorId,
      targetUserId,
      type,
      status,
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      fromClassId,
      toClassId,
      createdAt: Temporal.Instant.from(createdAt),
    })

    if (!cycle) return

    const itemStatuses = cycle.itemStatuses ?? ['PENDING', 'PENDING']
    const row = await db.orm.public.ExchangeCycle.create({
      status: cycle.status ?? 'PENDING',
      adminState: cycle.adminState ?? 'UNTREATED',
      origin: type,
    })
    await db.orm.public.ExchangeCycleSource.create({ cycleId: row.id, requestId: id })
    await db.orm.public.ExchangeParticipant.createAll(
      [creatorId, TARGET_ID].map((userId) => ({
        cycleId: row.id,
        userId,
      })),
    )
    await db.orm.public.ExchangeItem.createAll(
      [creatorId, TARGET_ID].map((userId, index) => ({
        cycleId: row.id,
        userId,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        fromClassId: index === 0 ? fromClassId : toClassId,
        toClassId: index === 0 ? toClassId : fromClassId,
        status: itemStatuses[index]!,
      })),
    )
  }

  it('lists only scoped offers with creator names and hydrated cycle summaries', async () => {
    await addOffer({
      id: 'open-in-scope',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-01-01T00:00:00Z',
    })
    await addOffer({
      id: 'matched-in-scope',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-01-02T00:00:00Z',
      cycle: { adminState: 'AWAITING_INFORMATION', itemStatuses: ['PENDING', 'INVALID'] },
    })
    await addOffer({
      id: 'out-of-scope',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
      createdAt: '2026-01-03T00:00:00Z',
    })

    const page = await repository.findForAdmin(ADMIN_ID, filters())

    expect(idsOf(page)).toEqual(['matched-in-scope', 'open-in-scope'])
    expect(page).toMatchObject({ page: 1, pageSize: 10, total: 2, totalPages: 1 })
    expect(page.requests[0]?.creatorName).toBe('Creator Test')
    expect(page.requests[0]?.cycle).toMatchObject({
      status: 'PENDING',
      adminState: 'AWAITING_INFORMATION',
      origin: 'URGENT',
      itemCount: 2,
      acceptedItemCount: 0,
      invalidItemCount: 1,
    })
    expect(page.requests[1]?.cycle).toBeNull()
  })

  it('filters by offer state, admin state, course and curricular year', async () => {
    await addOffer({
      id: 'direct-open',
      type: 'DIRECT',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-02-01T00:00:00Z',
    })
    await addOffer({
      id: 'marketplace-open',
      occurrence: secondOccurrence,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
      createdAt: '2026-02-02T00:00:00Z',
    })
    await addOffer({
      id: 'urgent-treated',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-02-03T00:00:00Z',
      cycle: { adminState: 'TREATED' },
    })
    await addOffer({
      id: 'urgent-awaiting',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: secondOccurrence,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
      createdAt: '2026-02-04T00:00:00Z',
      cycle: { adminState: 'AWAITING_INFORMATION' },
    })

    expect(idsOf(await repository.findForAdmin(ADMIN_ID, filters({ type: 'DIRECT' })))).toEqual(['direct-open'])
    expect(idsOf(await repository.findForAdmin(ADMIN_ID, filters({ status: 'OPEN' })))).toEqual([
      'marketplace-open',
      'direct-open',
    ])
    expect(idsOf(await repository.findForAdmin(ADMIN_ID, filters({ adminState: 'TREATED' })))).toEqual([
      'urgent-treated',
    ])
    expect(idsOf(await repository.findForAdmin(ADMIN_ID, filters({ activeStates: ['AWAITING_INFORMATION'] })))).toEqual(
      ['urgent-awaiting'],
    )
    expect(
      idsOf(await repository.findForAdmin(ADMIN_ID, filters({ activeCourse: primaryOccurrence.courseId }))),
    ).toEqual(['urgent-treated', 'direct-open'])
    expect(
      idsOf(
        await repository.findForAdmin(ADMIN_ID, filters({ activeCurricularYear: secondOccurrence.courseUnitYear })),
      ),
    ).toEqual(['urgent-awaiting', 'marketplace-open'])
  })

  it('returns a stable newest-first page with totals across all matching rows', async () => {
    for (const [id, createdAt] of [
      ['first', '2026-03-01T00:00:00Z'],
      ['second', '2026-03-02T00:00:00Z'],
      ['third', '2026-03-03T00:00:00Z'],
    ] as const) {
      await addOffer({
        id,
        occurrence: primaryOccurrence,
        fromClassId: primaryClasses[0]!.id,
        toClassId: primaryClasses[1]!.id,
        createdAt,
      })
    }

    const firstPage = await repository.findForAdmin(ADMIN_ID, filters({ page: 1, pageSize: 2 }))
    const secondPage = await repository.findForAdmin(ADMIN_ID, filters({ page: 2, pageSize: 2 }))

    expect(idsOf(firstPage)).toEqual(['third', 'second'])
    expect(idsOf(secondPage)).toEqual(['first'])
    expect(firstPage).toMatchObject({ total: 3, totalPages: 2 })
    expect(secondPage).toMatchObject({ total: 3, totalPages: 2 })
  })

  it('returns an empty page for an admin without occurrence scope', async () => {
    await addOffer({
      id: 'invisible',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })

    const page = await repository.findForAdmin(OTHER_STUDENT_ID, filters({ page: 2, pageSize: 5 }))

    expect(page).toEqual({ requests: [], page: 2, pageSize: 5, total: 0, totalPages: 0 })
  })
})
