import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import type {
  AdminExchangeFilters,
  AdminExchangePage,
  AdminMarketplaceFilters,
} from '@/domain/ports/admin-exchange.repository'
import type {
  AdminValidationState,
  ExchangeCycleStatus,
  ExchangeItemStatus,
  ExchangeOfferStatus,
  ExchangeType,
} from '@/domain/ports/exchange.repository'
import { db } from '@/infrastructure/database/prisma'
import { createPrismaAdminExchangeRepository } from '@/infrastructure/database/repositories/prisma-admin-exchange.repository'
import { createEnrollmentRepository } from '@/infrastructure/database/repositories/prisma-enrollment.repository'
import { createExchangeRepository } from '@/infrastructure/database/repositories/prisma-exchange.repository'

import {
  createTestUsers,
  deleteTestUsers,
  describeDb,
  listClasses,
  listOccurrenceDetails,
  raceWhileHoldingLock,
  type ClassRow,
  type OccurrenceDetails,
} from './support/db-test-utils'

// Exercises the real Prisma admin read queries: occurrence scope, creator names,
// cycle summaries, statistics, marketplace view, §10 filters and pagination.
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
  const exchanges = createExchangeRepository({ db })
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

  const marketplaceFilters = (overrides: Partial<AdminMarketplaceFilters> = {}): AdminMarketplaceFilters => ({
    page: 1,
    pageSize: 10,
    ...overrides,
  })

  const idsOf = (page: AdminExchangePage) => page.requests.map((request) => request.id)
  const marketplaceIdsOf = (page: Awaited<ReturnType<typeof repository.findMarketplaceForAdmin>>) =>
    page.offers.map((offer) => offer.id)

  async function cycleOf(offerId: string) {
    const sources = await db.orm.public.ExchangeCycleSource.where({ requestId: offerId }).select('cycleId').all()
    return db.orm.public.ExchangeCycle.where((cycle) => cycle.id.in(sources.map((source) => source.cycleId)))
      .select('status', 'adminState')
      .first()
  }

  async function deleteTestOffers(): Promise<void> {
    const requests = await db.orm.public.ExchangeRequest.where((request) => request.creatorId.in(TEST_USER_IDS))
      .select('id')
      .all()
    const requestIds = requests.map((request) => request.id)

    if (requestIds.length > 0) {
      const sources = await db.orm.public.ExchangeCycleSource.where((source) => source.requestId.in(requestIds))
        .select('cycleId')
        .all()
      const cycleIds = [...new Set(sources.map((source) => source.cycleId))]

      await db.orm.public.ExchangeCycleSource.where((source) => source.requestId.in(requestIds)).deleteAll()
      if (cycleIds.length > 0) {
        await db.orm.public.ExchangeCycleAdminAction.where((action) => action.cycleId.in(cycleIds)).deleteAll()
        await db.orm.public.ExchangeItem.where((item) => item.cycleId.in(cycleIds)).deleteAll()
        await db.orm.public.ExchangeParticipant.where((participant) => participant.cycleId.in(cycleIds)).deleteAll()
        await db.orm.public.ExchangeCycle.where((cycle) => cycle.id.in(cycleIds)).deleteAll()
      }
      await db.orm.public.ExchangeRequest.where((request) => request.id.in(requestIds)).deleteAll()
    }

    await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in(TEST_USER_IDS)).deleteAll()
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
    await db.orm.public.AdminCourse.where({ userId: ADMIN_ID }).deleteAll()
    await deleteTestUsers(TEST_USER_IDS)

    await createTestUsers([
      { id: ADMIN_ID, name: 'Admin Test', role: 'ADMIN' },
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
    await db.orm.public.AdminCourse.where({ userId: ADMIN_ID }).deleteAll()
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

  it('shows the newest cancelled cycle when an offer has no live cycle', async () => {
    await addOffer({
      id: 'reclaimed-cancelled',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    for (const [adminState, createdAt] of [
      ['REJECTED', '2026-01-01T00:00:00Z'],
      ['AWAITING_INFORMATION', '2026-02-01T00:00:00Z'],
    ] as const) {
      const cycle = await db.orm.public.ExchangeCycle.create({
        status: 'CANCELLED',
        adminState,
        origin: 'URGENT',
        createdAt: Temporal.Instant.from(createdAt),
      })
      await db.orm.public.ExchangeCycleSource.create({ cycleId: cycle.id, requestId: 'reclaimed-cancelled' })
    }

    const page = await repository.findForAdmin(ADMIN_ID, filters())

    expect(page.requests[0]?.cycle).toMatchObject({ status: 'CANCELLED', adminState: 'AWAITING_INFORMATION' })
  })

  it('regression #874: ignores offers whose occurrence id is reused in an unscoped year', async () => {
    const original = await db.orm.public.Occurrence.where({
      id: primaryOccurrence.id,
      year: primaryOccurrence.year,
    })
      .select('courseUnitId', 'courseId', 'semester', 'ects', 'url', 'hash')
      .first()
    if (!original) throw new Error('The scoped occurrence is missing from the seeded catalog')

    const years = await db.orm.public.Occurrence.where({ id: primaryOccurrence.id }).select('year').all()
    const reusedYear = Math.max(primaryOccurrence.year, ...years.map((row) => row.year)) + 1
    await db.orm.public.Occurrence.create({
      id: primaryOccurrence.id,
      year: reusedYear,
      courseUnitId: original.courseUnitId,
      courseId: original.courseId,
      semester: original.semester === 1 ? 2 : 1,
      ects: original.ects,
      url: original.url,
      hash: original.hash,
    })
    const reusedClasses = await db.orm.public.Class.createAll([
      { occurrenceId: primaryOccurrence.id, occurrenceYear: reusedYear, name: `Admin Reused A ${reusedYear}` },
      { occurrenceId: primaryOccurrence.id, occurrenceYear: reusedYear, name: `Admin Reused B ${reusedYear}` },
    ])
    const reusedClassIds = reusedClasses.map((classRow) => classRow.id)

    try {
      await addOffer({
        id: 'in-scope',
        occurrence: primaryOccurrence,
        fromClassId: primaryClasses[0]!.id,
        toClassId: primaryClasses[1]!.id,
        createdAt: '2026-01-01T00:00:00Z',
      })
      await addOffer({
        id: 'reused-id-out-of-scope',
        occurrence: { ...primaryOccurrence, year: reusedYear },
        fromClassId: reusedClassIds[0]!,
        toClassId: reusedClassIds[1]!,
        createdAt: '2026-01-02T00:00:00Z',
      })

      expect(idsOf(await repository.findForAdmin(ADMIN_ID, filters()))).toEqual(['in-scope'])
      expect(await repository.getStatisticsForAdmin(ADMIN_ID)).toMatchObject({
        total: 1,
        byType: { DIRECT: 0, MARKETPLACE: 1, URGENT: 0 },
      })
      expect(marketplaceIdsOf(await repository.findMarketplaceForAdmin(ADMIN_ID, marketplaceFilters()))).toEqual([
        'in-scope',
      ])
    } finally {
      await deleteTestOffers()
      await db.orm.public.Class.where((classRow) => classRow.id.in(reusedClassIds)).deleteAll()
      await db.orm.public.Occurrence.where({ id: primaryOccurrence.id, year: reusedYear }).deleteAll()
    }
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

  it('returns scoped dashboard totals by type and admin state', async () => {
    await addOffer({
      id: 'stats-direct',
      type: 'DIRECT',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'stats-marketplace',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'stats-urgent',
      type: 'URGENT',
      occurrence: secondOccurrence,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
    })
    await addOffer({
      id: 'stats-marketplace-treated',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { adminState: 'TREATED' },
    })
    await addOffer({
      id: 'stats-urgent-awaiting',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: secondOccurrence,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
      cycle: { adminState: 'AWAITING_INFORMATION' },
    })
    await addOffer({
      id: 'stats-direct-untreated',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { adminState: 'UNTREATED' },
    })
    await addOffer({
      id: 'stats-cancelled-open',
      status: 'CANCELLED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'stats-cancelled-cycle',
      status: 'CANCELLED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'CANCELLED', adminState: 'UNTREATED' },
    })
    await addOffer({
      id: 'stats-out-of-scope',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
      cycle: { adminState: 'REJECTED' },
    })

    expect(await repository.getStatisticsForAdmin(ADMIN_ID)).toEqual({
      total: 8,
      pending: 5,
      byType: { DIRECT: 2, MARKETPLACE: 4, URGENT: 2 },
      byAdminState: { UNTREATED: 2, TREATED: 1, REJECTED: 0, AWAITING_INFORMATION: 1 },
    })
    expect(await repository.getStatisticsForAdmin(OTHER_STUDENT_ID)).toEqual({
      total: 0,
      pending: 0,
      byType: { DIRECT: 0, MARKETPLACE: 0, URGENT: 0 },
      byAdminState: { UNTREATED: 0, TREATED: 0, REJECTED: 0, AWAITING_INFORMATION: 0 },
    })
  })

  it('lists only scoped marketplace offers with creator names and admin state', async () => {
    await addOffer({
      id: 'market-open',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-05-01T00:00:00Z',
    })
    await addOffer({
      id: 'market-awaiting',
      status: 'MATCHED',
      occurrence: secondOccurrence,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
      createdAt: '2026-05-02T00:00:00Z',
      cycle: { adminState: 'AWAITING_INFORMATION' },
    })
    await addOffer({
      id: 'direct-open',
      type: 'DIRECT',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'urgent-treated',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { adminState: 'TREATED' },
    })
    await addOffer({
      id: 'market-out-of-scope',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
    })

    const page = await repository.findMarketplaceForAdmin(ADMIN_ID, marketplaceFilters())

    expect(marketplaceIdsOf(page)).toEqual(['market-awaiting', 'market-open'])
    expect(page).toMatchObject({ page: 1, pageSize: 10, total: 2, totalPages: 1 })
    expect(page.offers[0]).toMatchObject({
      creatorId: CREATOR_ID,
      creatorName: 'Creator Test',
      adminState: 'AWAITING_INFORMATION',
      occurrenceId: secondOccurrence.id,
      occurrenceYear: secondOccurrence.year,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
    })
    expect(page.offers[1]).toMatchObject({ adminState: null, status: 'OPEN', occurrenceId: primaryOccurrence.id })
    expect(
      await repository.findMarketplaceForAdmin(OTHER_STUDENT_ID, marketplaceFilters({ page: 2, pageSize: 5 })),
    ).toEqual({
      offers: [],
      page: 2,
      pageSize: 5,
      total: 0,
      totalPages: 0,
    })
  })

  it('filters the admin marketplace by status, course, curricular year and state', async () => {
    await addOffer({
      id: 'market-primary-open',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-06-01T00:00:00Z',
    })
    await addOffer({
      id: 'market-second-open',
      occurrence: secondOccurrence,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
      createdAt: '2026-06-02T00:00:00Z',
    })
    await addOffer({
      id: 'market-treated',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-06-03T00:00:00Z',
      cycle: { adminState: 'TREATED' },
    })
    await addOffer({
      id: 'direct-in-second',
      type: 'DIRECT',
      occurrence: secondOccurrence,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
    })

    expect(
      marketplaceIdsOf(await repository.findMarketplaceForAdmin(ADMIN_ID, marketplaceFilters({ status: 'OPEN' }))),
    ).toEqual(['market-second-open', 'market-primary-open'])
    expect(
      marketplaceIdsOf(
        await repository.findMarketplaceForAdmin(ADMIN_ID, marketplaceFilters({ activeStates: ['TREATED'] })),
      ),
    ).toEqual(['market-treated'])
    expect(
      marketplaceIdsOf(
        await repository.findMarketplaceForAdmin(
          ADMIN_ID,
          marketplaceFilters({ activeCourse: primaryOccurrence.courseId }),
        ),
      ),
    ).toEqual(['market-treated', 'market-primary-open'])
    expect(
      marketplaceIdsOf(
        await repository.findMarketplaceForAdmin(
          ADMIN_ID,
          marketplaceFilters({ activeCurricularYear: secondOccurrence.courseUnitYear }),
        ),
      ),
    ).toEqual(['market-second-open'])

    const paged = await repository.findMarketplaceForAdmin(ADMIN_ID, marketplaceFilters({ pageSize: 2 }))
    expect(marketplaceIdsOf(paged)).toEqual(['market-treated', 'market-second-open'])
    expect(paged).toMatchObject({ total: 3, totalPages: 2 })
  })

  it('resolves a scoped decidable decision target with its cycle moves', async () => {
    await addOffer({
      id: 'target-awaiting',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'AWAITING_INFORMATION' },
    })

    const target = await repository.resolveDecisionTarget(ADMIN_ID, 'target-awaiting')

    expect(target.kind).toBe('ok')
    if (target.kind !== 'ok') return
    expect(target.items).toHaveLength(2)
    expect(target.items).toEqual(
      expect.arrayContaining([
        {
          userId: CREATOR_ID,
          occurrenceId: primaryOccurrence.id,
          occurrenceYear: primaryOccurrence.year,
          fromClassId: primaryClasses[0]!.id,
          toClassId: primaryClasses[1]!.id,
        },
        {
          userId: TARGET_ID,
          occurrenceId: primaryOccurrence.id,
          occurrenceYear: primaryOccurrence.year,
          fromClassId: primaryClasses[1]!.id,
          toClassId: primaryClasses[0]!.id,
        },
      ]),
    )
  })

  it('refuses decision targets outside scope, missing, unclaimed, cancelled or final', async () => {
    await addOffer({
      id: 'target-out-of-scope',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })
    await addOffer({
      id: 'target-unclaimed',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'target-cancelled',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'CANCELLED', adminState: 'UNTREATED' },
    })
    await addOffer({
      id: 'target-treated',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'TREATED' },
    })
    await addOffer({
      id: 'target-bundle-out-of-scope',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })
    const bundleSources = await db.orm.public.ExchangeCycleSource.where({ requestId: 'target-bundle-out-of-scope' })
      .select('cycleId')
      .all()
    await db.orm.public.ExchangeItem.create({
      cycleId: bundleSources[0]!.cycleId,
      userId: CREATOR_ID,
      occurrenceId: outOfScopeOccurrence.id,
      occurrenceYear: outOfScopeOccurrence.year,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
    })

    expect(await repository.resolveDecisionTarget(ADMIN_ID, 'missing-offer')).toEqual({ kind: 'not-found' })
    expect(await repository.resolveDecisionTarget(ADMIN_ID, 'target-out-of-scope')).toEqual({ kind: 'forbidden' })
    expect(await repository.resolveDecisionTarget(ADMIN_ID, 'target-bundle-out-of-scope')).toEqual({
      kind: 'forbidden',
    })
    expect(await repository.resolveDecisionTarget(ADMIN_ID, 'target-unclaimed')).toEqual({
      kind: 'no-pending-cycle',
    })
    expect(await repository.resolveDecisionTarget(ADMIN_ID, 'target-cancelled')).toEqual({
      kind: 'no-pending-cycle',
    })
    expect(await repository.resolveDecisionTarget(ADMIN_ID, 'target-treated')).toEqual({ kind: 'not-decidable' })
  })

  it('accepts a scoped direct cycle atomically and applies both moves', async () => {
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])
    await addOffer({
      id: 'direct-accept',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', itemStatuses: ['PENDING', 'PENDING'] },
    })

    const outcome = await repository.acceptForAdmin(ADMIN_ID, 'direct-accept')

    expect(outcome.kind).toBe('ok')
    if (outcome.kind !== 'ok') return
    expect(outcome.cycle.adminState).toBe('TREATED')
    expect(outcome.cycle.status).toBe('PENDING')
    expect(outcome.cycle.lastValidatedAt).not.toBeNull()

    const creatorEnrollments = await db.orm.public.Enrollment.where({ userId: CREATOR_ID })
      .where((enrollment) => enrollment.classId.in([primaryClasses[0]!.id, primaryClasses[1]!.id]))
      .select('classId')
      .all()
    const targetEnrollments = await db.orm.public.Enrollment.where({ userId: TARGET_ID })
      .where((enrollment) => enrollment.classId.in([primaryClasses[0]!.id, primaryClasses[1]!.id]))
      .select('classId')
      .all()

    expect(creatorEnrollments.map((row) => row.classId)).toEqual([primaryClasses[1]!.id])
    expect(targetEnrollments.map((row) => row.classId)).toEqual([primaryClasses[0]!.id])
    expect(
      await db.orm.public.ExchangeCycleAdminAction.where({ cycleId: outcome.cycle.id })
        .select('adminId', 'fromState', 'toState')
        .all(),
    ).toEqual([{ adminId: ADMIN_ID, fromState: 'UNTREATED', toState: 'TREATED' }])
  })

  it('keeps an approved swap through automatic refreshes until Sigarra shows it', async () => {
    const enrollments = createEnrollmentRepository({ db })
    const from = primaryClasses[0]!
    const to = primaryClasses[1]!
    const snapshotOf = (classRow: ClassRow) => [
      { occurrenceId: classRow.occurrenceId, occurrenceYear: classRow.occurrenceYear, className: classRow.name },
    ]
    const classIdsOf = async (userId: string) =>
      (await db.orm.public.Enrollment.where({ userId }).select('classId').all()).map((row) => row.classId)
    const refresh = async (userId: string, classRow: ClassRow) =>
      enrollments.refreshForUser(userId, snapshotOf(classRow), (await enrollments.getSyncState(userId))!.syncedAt)

    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: from.id },
      { userId: TARGET_ID, classId: to.id },
    ])
    await addOffer({
      id: 'direct-ahead',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: from.id,
      toClassId: to.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', itemStatuses: ['PENDING', 'PENDING'] },
    })
    const before = (await enrollments.getSyncState(CREATOR_ID))!.syncedAt
    expect((await repository.acceptForAdmin(ADMIN_ID, 'direct-ahead')).kind).toBe('ok')

    // A refresh that read the state before the approval is discarded.
    expect(await enrollments.refreshForUser(CREATOR_ID, snapshotOf(from), before)).toEqual({ kind: 'skipped' })

    // Later refreshes still get the pre-swap class from Sigarra.
    expect(await refresh(CREATOR_ID, from)).toEqual({ kind: 'replaced', written: 1 })
    expect(await refresh(TARGET_ID, to)).toEqual({ kind: 'replaced', written: 1 })
    expect(await classIdsOf(CREATOR_ID)).toEqual([to.id])
    expect(await classIdsOf(TARGET_ID)).toEqual([from.id])

    // Once Sigarra shows the swap, undoing it there is followed.
    await refresh(CREATOR_ID, to)
    expect(await classIdsOf(CREATOR_ID)).toEqual([to.id])
    await refresh(CREATOR_ID, from)
    expect(await classIdsOf(CREATOR_ID)).toEqual([from.id])

    // A manual refresh that shows the swap counts too.
    await enrollments.replaceForUser(TARGET_ID, snapshotOf(from))
    await refresh(TARGET_ID, to)
    expect(await classIdsOf(TARGET_ID)).toEqual([to.id])
  })

  it('follows Sigarra again when it never shows an approved swap within the time limit', async () => {
    const enrollments = createEnrollmentRepository({ db, adminDecisionKeepDays: 7 })
    const from = primaryClasses[0]!
    const to = primaryClasses[1]!
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: from.id },
      { userId: TARGET_ID, classId: to.id },
    ])
    await addOffer({
      id: 'direct-expired',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: from.id,
      toClassId: to.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', itemStatuses: ['PENDING', 'PENDING'] },
    })
    const outcome = await repository.acceptForAdmin(ADMIN_ID, 'direct-expired')
    if (outcome.kind !== 'ok') throw new Error(`Expected the swap to be approved, got ${outcome.kind}`)

    const refreshApprovedDaysAgo = async (days: number) => {
      await db.orm.public.ExchangeCycleAdminAction.where({ cycleId: outcome.cycle.id }).updateAndCount({
        createdAt: Temporal.Now.instant().subtract({ hours: days * 24 }),
      })
      await enrollments.refreshForUser(
        CREATOR_ID,
        [{ occurrenceId: from.occurrenceId, occurrenceYear: from.occurrenceYear, className: from.name }],
        (await enrollments.getSyncState(CREATOR_ID))!.syncedAt,
      )
      return db.orm.public.Enrollment.where({ userId: CREATOR_ID }).select('classId').all()
    }

    expect(await refreshApprovedDaysAgo(6)).toEqual([{ classId: to.id }])
    expect(await refreshApprovedDaysAgo(8)).toEqual([{ classId: from.id }])
  })

  describe('with several approved swaps in one occurrence', () => {
    const enrollments = createEnrollmentRepository({ db, adminDecisionKeepDays: 7 })
    const classOf = async () =>
      (await db.orm.public.Enrollment.where({ userId: CREATOR_ID }).select('classId').all()).map((row) => row.classId)
    const snapshotOf = (classRow: ClassRow) => [
      { occurrenceId: classRow.occurrenceId, occurrenceYear: classRow.occurrenceYear, className: classRow.name },
    ]
    const refreshTo = async (classRow: ClassRow) => {
      const { syncedAt } = (await enrollments.getSyncState(CREATOR_ID))!
      await enrollments.refreshForUser(CREATOR_ID, snapshotOf(classRow), syncedAt)
      return classOf()
    }
    /** Approves a swap that moves the creator, and returns its cycle id. */
    const approveSwap = async (id: string, from: ClassRow, to: ClassRow) => {
      await db.orm.public.Enrollment.where({ userId: TARGET_ID }).deleteAll()
      await db.orm.public.Enrollment.create({ userId: TARGET_ID, classId: to.id })
      await addOffer({
        id,
        type: 'DIRECT',
        status: 'MATCHED',
        occurrence: primaryOccurrence,
        fromClassId: from.id,
        toClassId: to.id,
        cycle: { status: 'PENDING', adminState: 'UNTREATED', itemStatuses: ['PENDING', 'PENDING'] },
      })
      const outcome = await repository.acceptForAdmin(ADMIN_ID, id)
      if (outcome.kind !== 'ok') throw new Error(`Expected ${id} to be approved, got ${outcome.kind}`)
      return outcome.cycle.id
    }
    const backdate = (cycleId: string, days: number) =>
      db.orm.public.ExchangeCycleAdminAction.where({ cycleId }).updateAndCount({
        createdAt: Temporal.Now.instant().subtract({ hours: days * 24 }),
      })

    let a: ClassRow
    let b: ClassRow
    let c: ClassRow

    beforeEach(async () => {
      a = primaryClasses[0]!
      b = primaryClasses[1]!
      // The demo catalog has two classes per occurrence.
      c = await db.orm.public.Class.create({
        id: Math.max(...(await listClasses()).map((row) => row.id)) + 1,
        occurrenceId: a.occurrenceId,
        occurrenceYear: a.occurrenceYear,
        name: 'SWAP-CHAIN-TEST',
      })
      await db.orm.public.Enrollment.create({ userId: CREATOR_ID, classId: a.id })
    })

    afterEach(async () => {
      await deleteTestOffers()
      await db.orm.public.Enrollment.where({ classId: c.id }).deleteAll()
      await db.orm.public.Class.where({ id: c.id }).deleteAll()
    })

    it('keeps the last class while Sigarra catches up one swap at a time', async () => {
      await approveSwap('chain-1', a, b)
      await approveSwap('chain-2', b, c)

      expect(await refreshTo(a)).toEqual([c.id])
      expect(await refreshTo(b)).toEqual([c.id])
      expect(await refreshTo(c)).toEqual([c.id])
      // Sigarra has shown both swaps, so its next change is followed.
      expect(await refreshTo(a)).toEqual([a.id])
    })

    it('counts the time limit of the whole chain from the latest swap', async () => {
      const first = await approveSwap('chain-old', a, b)
      const second = await approveSwap('chain-recent', b, c)
      await backdate(first, 8)
      expect(await refreshTo(a)).toEqual([c.id])

      await backdate(first, 9)
      await backdate(second, 8)
      expect(await refreshTo(a)).toEqual([a.id])
    })

    it('ignores a swap that a manual refresh undid before the next one', async () => {
      await approveSwap('undone', a, b)
      await enrollments.replaceForUser(CREATOR_ID, snapshotOf(a))
      await approveSwap('replacement', a, c)

      expect(await refreshTo(a)).toEqual([c.id])
    })
  })

  it('refuses decisions when any occurrence in the cycle is outside admin scope', async () => {
    await addOffer({
      id: 'bundle-out-of-scope',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })
    const sources = await db.orm.public.ExchangeCycleSource.where({ requestId: 'bundle-out-of-scope' })
      .select('cycleId')
      .all()
    await db.orm.public.ExchangeItem.create({
      cycleId: sources[0]!.cycleId,
      userId: CREATOR_ID,
      occurrenceId: outOfScopeOccurrence.id,
      occurrenceYear: outOfScopeOccurrence.year,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
    })

    expect(await repository.acceptForAdmin(ADMIN_ID, 'bundle-out-of-scope')).toEqual({ kind: 'forbidden' })
    expect(await repository.rejectForAdmin(ADMIN_ID, 'bundle-out-of-scope')).toEqual({ kind: 'forbidden' })
    expect(await repository.markAwaitingInformationForAdmin(ADMIN_ID, 'bundle-out-of-scope')).toEqual({
      kind: 'forbidden',
    })
  })

  it('refuses decisions after the admin is demoted', async () => {
    await addOffer({
      id: 'demoted-admin',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })
    await db.orm.public.User.where({ id: ADMIN_ID }).update({ role: 'USER' })

    expect(await repository.rejectForAdmin(ADMIN_ID, 'demoted-admin')).toEqual({ kind: 'forbidden' })
  })

  it('lets admins still decide a live cycle after every participant accepted', async () => {
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])
    await addOffer({
      id: 'accepted-undecided',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'ACCEPTED', adminState: 'UNTREATED', itemStatuses: ['ACCEPTED', 'ACCEPTED'] },
    })

    const outcome = await repository.acceptForAdmin(ADMIN_ID, 'accepted-undecided')

    expect(outcome).toMatchObject({ kind: 'ok', cycle: { status: 'ACCEPTED', adminState: 'TREATED' } })
  })

  it('keeps an accepted cycle consistent when admin approval races a participant accept', async () => {
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])
    await addOffer({
      id: 'admin-vs-accept',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', itemStatuses: ['PENDING', 'PENDING'] },
    })
    const first = await exchanges.acceptCycle({ offerId: 'admin-vs-accept', userId: CREATOR_ID })
    expect(first.kind).toBe('accepted')

    const {
      results: [adminOutcome, participantOutcome],
    } = await raceWhileHoldingLock({
      lock: async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: 'admin-vs-accept' }).forNoKeyUpdate().select('id').first()
      },
      start: () =>
        [
          repository.acceptForAdmin(ADMIN_ID, 'admin-vs-accept'),
          exchanges.acceptCycle({ offerId: 'admin-vs-accept', userId: TARGET_ID }),
        ] as const,
      onTimeout: 'admin approval and participant accept never both blocked on the offer lock',
    })

    expect(adminOutcome.kind).toBe('ok')
    expect(participantOutcome.kind).toBe('accepted')
    if (adminOutcome.kind !== 'ok' || participantOutcome.kind !== 'accepted') return
    expect(adminOutcome.cycle.adminState).toBe('TREATED')
    expect(participantOutcome.cycle.status).toBe('ACCEPTED')

    const source = await db.orm.public.ExchangeCycleSource.where({ requestId: 'admin-vs-accept' })
      .select('cycleId')
      .first()
    expect(source).toBeDefined()
    const cycleId = source!.cycleId
    const cycle = await db.orm.public.ExchangeCycle.where({ id: cycleId })
      .select('status', 'adminState', 'lastValidatedAt')
      .first()
    const items = await db.orm.public.ExchangeItem.where({ cycleId })
      .select('userId', 'status', 'acceptedAt', 'statusReason')
      .all()
    const actions = await db.orm.public.ExchangeCycleAdminAction.where({ cycleId })
      .select('adminId', 'fromState', 'toState')
      .all()
    const enrollments = (
      await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in([CREATOR_ID, TARGET_ID]))
        .select('userId', 'classId')
        .all()
    ).sort((first, second) => first.userId.localeCompare(second.userId) || first.classId - second.classId)

    expect(cycle).toMatchObject({ status: 'ACCEPTED', adminState: 'TREATED' })
    expect(cycle?.lastValidatedAt).not.toBeNull()
    expect(items).toHaveLength(2)
    expect(items.every((item) => item.status === 'ACCEPTED' && item.acceptedAt !== null)).toBe(true)
    expect(actions).toEqual([{ adminId: ADMIN_ID, fromState: 'UNTREATED', toState: 'TREATED' }])
    expect(enrollments).toEqual([
      { userId: CREATOR_ID, classId: primaryClasses[1]!.id },
      { userId: TARGET_ID, classId: primaryClasses[0]!.id },
    ])
    expect(await db.orm.public.ExchangeRequest.where({ creatorId: CREATOR_ID }).select('id').all()).toHaveLength(1)
    expect(
      await db.orm.public.ExchangeCycleSource.where({ requestId: 'admin-vs-accept' }).select('cycleId').all(),
    ).toHaveLength(1)
    expect(await db.orm.public.ExchangeParticipant.where({ cycleId }).select('userId').all()).toHaveLength(2)
  })

  it('serializes admin approval with a participant cancellation', async () => {
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])
    await addOffer({
      id: 'admin-vs-cancel',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })

    const {
      results: [adminOutcome, cancelOutcome],
    } = await raceWhileHoldingLock({
      lock: async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: 'admin-vs-cancel' }).forNoKeyUpdate().select('id').first()
      },
      start: () =>
        [
          repository.acceptForAdmin(ADMIN_ID, 'admin-vs-cancel'),
          exchanges.cancelOffer({
            offerId: 'admin-vs-cancel',
            reason: 'Cancelled by the offer creator',
          }),
        ] as const,
      onTimeout: 'admin approval and participant cancellation never both blocked on the offer lock',
    })

    const source = await db.orm.public.ExchangeCycleSource.where({ requestId: 'admin-vs-cancel' })
      .select('cycleId')
      .first()
    expect(source).toBeDefined()
    const cycleId = source!.cycleId
    const cycle = await db.orm.public.ExchangeCycle.where({ id: cycleId })
      .select('status', 'adminState', 'lastValidatedAt')
      .first()
    const items = await db.orm.public.ExchangeItem.where({ cycleId })
      .select('userId', 'status', 'acceptedAt', 'statusReason')
      .all()
    const actions = await db.orm.public.ExchangeCycleAdminAction.where({ cycleId })
      .select('adminId', 'fromState', 'toState')
      .all()
    const enrollments = (
      await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in([CREATOR_ID, TARGET_ID]))
        .select('userId', 'classId')
        .all()
    ).sort((first, second) => first.userId.localeCompare(second.userId) || first.classId - second.classId)

    if (adminOutcome.kind === 'no-pending-cycle') {
      expect(cancelOutcome).toMatchObject({ kind: 'cancelled', offer: { status: 'CANCELLED' } })
      expect(cycle).toMatchObject({ status: 'CANCELLED', adminState: 'UNTREATED', lastValidatedAt: null })
      expect(items).toHaveLength(2)
      expect(
        items.every(
          (item) =>
            item.status === 'CANCELLED' &&
            item.acceptedAt === null &&
            item.statusReason === 'Cancelled by the offer creator',
        ),
      ).toBe(true)
      expect(actions).toEqual([])
      expect(enrollments).toEqual([
        { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
        { userId: TARGET_ID, classId: primaryClasses[1]!.id },
      ])
    } else {
      expect(adminOutcome).toMatchObject({ kind: 'ok', cycle: { adminState: 'TREATED' } })
      expect(cancelOutcome).toEqual({ kind: 'cycle-accepted' })
      expect(cycle).toMatchObject({ status: 'PENDING', adminState: 'TREATED' })
      expect(cycle?.lastValidatedAt).not.toBeNull()
      expect(items).toHaveLength(2)
      expect(items.every((item) => item.status === 'PENDING' && item.statusReason === null)).toBe(true)
      expect(actions).toEqual([{ adminId: ADMIN_ID, fromState: 'UNTREATED', toState: 'TREATED' }])
      expect(enrollments).toEqual([
        { userId: CREATOR_ID, classId: primaryClasses[1]!.id },
        { userId: TARGET_ID, classId: primaryClasses[0]!.id },
      ])
    }
    expect(await db.orm.public.ExchangeRequest.where({ creatorId: CREATOR_ID }).select('id').all()).toHaveLength(1)
    expect(
      await db.orm.public.ExchangeCycleSource.where({ requestId: 'admin-vs-cancel' }).select('cycleId').all(),
    ).toHaveLength(1)
    expect(await db.orm.public.ExchangeParticipant.where({ cycleId }).select('userId').all()).toHaveLength(2)
  })

  it('rejects an invalid approval without writing any enrollment changes', async () => {
    await db.orm.public.Enrollment.create({ userId: CREATOR_ID, classId: primaryClasses[0]!.id })
    // target is missing the fromClass enrollment, so the cycle is invalid
    await addOffer({
      id: 'direct-invalid',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', itemStatuses: ['PENDING', 'PENDING'] },
    })

    const outcome = await repository.acceptForAdmin(ADMIN_ID, 'direct-invalid')

    expect(outcome).toEqual({
      kind: 'invalid-items',
      items: [
        {
          userId: TARGET_ID,
          occurrenceId: primaryOccurrence.id,
          occurrenceYear: primaryOccurrence.year,
          reason: 'Participant is no longer enrolled in the class they give up',
        },
      ],
    })

    const creatorEnrollments = await db.orm.public.Enrollment.where({ userId: CREATOR_ID })
      .where((enrollment) => enrollment.classId.in([primaryClasses[0]!.id, primaryClasses[1]!.id]))
      .select('classId')
      .all()
    const targetEnrollments = await db.orm.public.Enrollment.where({ userId: TARGET_ID })
      .where((enrollment) => enrollment.classId.in([primaryClasses[0]!.id, primaryClasses[1]!.id]))
      .select('classId')
      .all()
    const invalidSources = await db.orm.public.ExchangeCycleSource.where({ requestId: 'direct-invalid' })
      .select('cycleId')
      .all()
    const cycle = await db.orm.public.ExchangeCycle.where((row) =>
      row.id.in(invalidSources.map((source) => source.cycleId)),
    )
      .select('adminState')
      .first()

    expect(creatorEnrollments.map((row) => row.classId)).toEqual([primaryClasses[0]!.id])
    expect(targetEnrollments).toEqual([])
    expect(cycle?.adminState).toBe('UNTREATED')
  })

  it('rolls back the whole approval when a mid-write failure happens', async () => {
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])
    await addOffer({
      id: 'direct-rollback',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', itemStatuses: ['PENDING', 'PENDING'] },
    })

    const originalTransaction = db.transaction.bind(db)
    let creates = 0
    ;(db as unknown as { transaction: typeof db.transaction }).transaction = (async (fn: (tx: any) => Promise<any>) =>
      originalTransaction(async (tx: any) => {
        const originalCreate = tx.orm.public.Enrollment.create.bind(tx.orm.public.Enrollment)
        tx.orm.public.Enrollment.create = async (...args: any[]) => {
          creates++
          if (creates === 2) throw new Error('forced-mid-write-failure')
          return originalCreate(...args)
        }
        return fn(tx)
      })) as typeof db.transaction

    try {
      await expect(repository.acceptForAdmin(ADMIN_ID, 'direct-rollback')).rejects.toThrow('forced-mid-write-failure')
    } finally {
      ;(db as unknown as { transaction: typeof db.transaction }).transaction = originalTransaction
    }

    const creatorEnrollments = await db.orm.public.Enrollment.where({ userId: CREATOR_ID })
      .where((enrollment) => enrollment.classId.in([primaryClasses[0]!.id, primaryClasses[1]!.id]))
      .select('classId')
      .all()
    const targetEnrollments = await db.orm.public.Enrollment.where({ userId: TARGET_ID })
      .where((enrollment) => enrollment.classId.in([primaryClasses[0]!.id, primaryClasses[1]!.id]))
      .select('classId')
      .all()
    const rollbackSources = await db.orm.public.ExchangeCycleSource.where({ requestId: 'direct-rollback' })
      .select('cycleId')
      .all()
    const cycle = await db.orm.public.ExchangeCycle.where((row) =>
      row.id.in(rollbackSources.map((source) => source.cycleId)),
    )
      .select('adminState')
      .first()

    expect(creatorEnrollments.map((row) => row.classId)).toEqual([primaryClasses[0]!.id])
    expect(targetEnrollments.map((row) => row.classId)).toEqual([primaryClasses[1]!.id])
    expect(cycle?.adminState).toBe('UNTREATED')
  })

  it('refuses forbidden, missing, cycle-changed and not-decidable approvals without writing', async () => {
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])
    await addOffer({
      id: 'out-of-scope-direct',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })
    await addOffer({
      id: 'accepted-cycle',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'ACCEPTED', adminState: 'TREATED', itemStatuses: ['ACCEPTED', 'ACCEPTED'] },
    })
    await addOffer({
      id: 'treated-cycle',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'TREATED' },
    })
    await addOffer({
      id: 'unclaimed-offer',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'cycle-changed',
      type: 'DIRECT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', itemStatuses: ['PENDING', 'PENDING'] },
    })

    const staleCycleSource = await db.orm.public.ExchangeCycleSource.where({ requestId: 'cycle-changed' })
      .select('cycleId')
      .first()
    expect(staleCycleSource).toBeDefined()
    expect(await repository.acceptForAdmin(ADMIN_ID, 'cycle-changed', 'already-replaced-cycle')).toEqual({
      kind: 'cycle-changed',
      cycleId: staleCycleSource!.cycleId,
    })

    expect(await repository.acceptForAdmin(ADMIN_ID, 'out-of-scope-direct')).toEqual({ kind: 'forbidden' })
    expect(await repository.acceptForAdmin(ADMIN_ID, 'missing-offer')).toEqual({ kind: 'not-found' })
    expect(await repository.acceptForAdmin(ADMIN_ID, 'accepted-cycle')).toEqual({ kind: 'not-decidable' })
    expect(await repository.acceptForAdmin(ADMIN_ID, 'unclaimed-offer')).toEqual({ kind: 'no-pending-cycle' })
    expect(await repository.rejectForAdmin(ADMIN_ID, 'cycle-changed', 'already-replaced-cycle')).toEqual({
      kind: 'cycle-changed',
      cycleId: staleCycleSource!.cycleId,
    })
    expect(await repository.acceptForAdmin(ADMIN_ID, 'treated-cycle')).toEqual({ kind: 'not-decidable' })

    const originalTransaction = db.transaction.bind(db)
    let swapped = false
    let replacementCycleId: string | undefined
    ;(db as unknown as { transaction: typeof db.transaction }).transaction = (async (fn: (tx: any) => Promise<any>) => {
      if (!swapped) {
        swapped = true
        const sources = await db.orm.public.ExchangeCycleSource.where({ requestId: 'cycle-changed' })
          .select('cycleId')
          .all()
        const oldCycleId = sources[0]!.cycleId
        await db.orm.public.ExchangeCycle.where({ id: oldCycleId }).update({ status: 'CANCELLED' })
        const replacement = await db.orm.public.ExchangeCycle.create({
          status: 'PENDING',
          adminState: 'UNTREATED',
          origin: 'DIRECT',
        })
        replacementCycleId = replacement.id
        await db.orm.public.ExchangeCycleSource.create({ cycleId: replacement.id, requestId: 'cycle-changed' })
        await db.orm.public.ExchangeParticipant.createAll([
          { cycleId: replacement.id, userId: CREATOR_ID },
          { cycleId: replacement.id, userId: TARGET_ID },
        ])
        await db.orm.public.ExchangeItem.createAll([
          {
            cycleId: replacement.id,
            userId: CREATOR_ID,
            occurrenceId: primaryOccurrence.id,
            occurrenceYear: primaryOccurrence.year,
            fromClassId: primaryClasses[0]!.id,
            toClassId: primaryClasses[1]!.id,
            status: 'PENDING',
          },
          {
            cycleId: replacement.id,
            userId: TARGET_ID,
            occurrenceId: primaryOccurrence.id,
            occurrenceYear: primaryOccurrence.year,
            fromClassId: primaryClasses[1]!.id,
            toClassId: primaryClasses[0]!.id,
            status: 'PENDING',
          },
        ])
      }
      return originalTransaction(fn)
    }) as typeof db.transaction

    let cycleChanged: unknown
    try {
      cycleChanged = await repository.acceptForAdmin(ADMIN_ID, 'cycle-changed')
    } finally {
      ;(db as unknown as { transaction: typeof db.transaction }).transaction = originalTransaction
    }

    expect(replacementCycleId).toBeDefined()
    expect(cycleChanged).toEqual({ kind: 'cycle-changed', cycleId: replacementCycleId })

    const creatorEnrollments = await db.orm.public.Enrollment.where({ userId: CREATOR_ID })
      .where((enrollment) => enrollment.classId.in([primaryClasses[0]!.id, primaryClasses[1]!.id]))
      .select('classId')
      .all()
    const targetEnrollments = await db.orm.public.Enrollment.where({ userId: TARGET_ID })
      .where((enrollment) => enrollment.classId.in([primaryClasses[0]!.id, primaryClasses[1]!.id]))
      .select('classId')
      .all()
    expect(creatorEnrollments.map((row) => row.classId)).toEqual([primaryClasses[0]!.id])
    expect(targetEnrollments.map((row) => row.classId)).toEqual([primaryClasses[1]!.id])
  })

  it('rejects and marks awaiting information without touching enrollments or items', async () => {
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])
    for (const [id, adminState] of [
      ['state-reject', 'UNTREATED'],
      ['state-awaiting', 'UNTREATED'],
      ['state-from-awaiting', 'AWAITING_INFORMATION'],
    ] as const) {
      await addOffer({
        id,
        type: 'URGENT',
        status: 'MATCHED',
        occurrence: primaryOccurrence,
        fromClassId: primaryClasses[0]!.id,
        toClassId: primaryClasses[1]!.id,
        cycle: { status: 'PENDING', adminState },
      })
    }

    expect(await repository.rejectForAdmin(ADMIN_ID, 'state-reject')).toMatchObject({
      kind: 'ok',
      cycle: { status: 'PENDING', adminState: 'REJECTED' },
    })
    expect(await repository.markAwaitingInformationForAdmin(ADMIN_ID, 'state-awaiting')).toMatchObject({
      kind: 'ok',
      cycle: { status: 'PENDING', adminState: 'AWAITING_INFORMATION' },
    })
    expect(await repository.rejectForAdmin(ADMIN_ID, 'state-from-awaiting')).toMatchObject({
      kind: 'ok',
      cycle: { status: 'PENDING', adminState: 'REJECTED' },
    })

    expect((await cycleOf('state-reject'))?.adminState).toBe('REJECTED')
    expect((await cycleOf('state-awaiting'))?.adminState).toBe('AWAITING_INFORMATION')
    expect((await cycleOf('state-from-awaiting'))?.adminState).toBe('REJECTED')
    const rejectedSources = await db.orm.public.ExchangeCycleSource.where({ requestId: 'state-reject' })
      .select('cycleId')
      .all()
    expect(
      await db.orm.public.ExchangeCycleAdminAction.where({ cycleId: rejectedSources[0]!.cycleId })
        .select('adminId', 'fromState', 'toState')
        .all(),
    ).toEqual([{ adminId: ADMIN_ID, fromState: 'UNTREATED', toState: 'REJECTED' }])

    const enrollments = await db.orm.public.Enrollment.where((enrollment) =>
      enrollment.userId.in([CREATOR_ID, TARGET_ID]),
    )
      .select('userId', 'classId')
      .all()
    expect(enrollments).toEqual([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])

    const items = await db.orm.public.ExchangeItem.where((item) => item.userId.in([CREATOR_ID, TARGET_ID]))
      .select('status')
      .all()
    expect(items.every((item) => item.status === 'PENDING')).toBe(true)
  })

  it('refuses state-only decisions outside scope or without a decidable pending cycle', async () => {
    await addOffer({
      id: 'state-out-of-scope',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })
    await addOffer({
      id: 'state-treated',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'TREATED' },
    })
    await addOffer({
      id: 'state-rejected',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'REJECTED' },
    })
    await addOffer({
      id: 'state-accepted',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'ACCEPTED', adminState: 'TREATED', itemStatuses: ['ACCEPTED', 'ACCEPTED'] },
    })
    await addOffer({
      id: 'state-unclaimed',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })

    expect(await repository.rejectForAdmin(ADMIN_ID, 'state-out-of-scope')).toEqual({ kind: 'forbidden' })
    expect(await repository.markAwaitingInformationForAdmin(ADMIN_ID, 'state-out-of-scope')).toEqual({
      kind: 'forbidden',
    })
    expect(await repository.rejectForAdmin(ADMIN_ID, 'missing-offer')).toEqual({ kind: 'not-found' })
    expect(await repository.markAwaitingInformationForAdmin(ADMIN_ID, 'state-treated')).toEqual({
      kind: 'not-decidable',
    })
    expect(await repository.rejectForAdmin(ADMIN_ID, 'state-rejected')).toEqual({ kind: 'not-decidable' })
    expect(await repository.markAwaitingInformationForAdmin(ADMIN_ID, 'state-accepted')).toEqual({
      kind: 'not-decidable',
    })
    expect(await repository.rejectForAdmin(ADMIN_ID, 'state-unclaimed')).toEqual({ kind: 'no-pending-cycle' })

    expect((await cycleOf('state-treated'))?.adminState).toBe('TREATED')
    expect((await cycleOf('state-rejected'))?.adminState).toBe('REJECTED')
  })

  it('resolves urgent assignment targets only inside admin scope', async () => {
    await addOffer({
      id: 'assign-open',
      type: 'URGENT',
      status: 'OPEN',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'assign-cancelled-cycle',
      type: 'URGENT',
      status: 'OPEN',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'CANCELLED', adminState: 'UNTREATED' },
    })
    await addOffer({
      id: 'assign-matched',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })
    await addOffer({
      id: 'assign-marketplace',
      type: 'MARKETPLACE',
      status: 'OPEN',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'assign-closed-offer',
      type: 'URGENT',
      status: 'CANCELLED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'assign-out-of-scope',
      type: 'URGENT',
      status: 'OPEN',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
    })

    expect(await repository.resolveUrgentAssignmentTarget(ADMIN_ID, 'assign-open')).toEqual({ kind: 'ok' })
    expect(await repository.resolveUrgentAssignmentTarget(ADMIN_ID, 'assign-cancelled-cycle')).toEqual({ kind: 'ok' })
    expect(await repository.resolveUrgentAssignmentTarget(ADMIN_ID, 'assign-matched')).toEqual({
      kind: 'already-materialised',
    })
    expect(await repository.resolveUrgentAssignmentTarget(ADMIN_ID, 'assign-marketplace')).toEqual({
      kind: 'not-urgent',
      offerType: 'MARKETPLACE',
    })
    expect(await repository.resolveUrgentAssignmentTarget(ADMIN_ID, 'assign-closed-offer')).toEqual({
      kind: 'not-open',
      status: 'CANCELLED',
    })
    expect(await repository.resolveUrgentAssignmentTarget(ADMIN_ID, 'assign-out-of-scope')).toEqual({
      kind: 'forbidden',
    })
    expect(await repository.resolveUrgentAssignmentTarget(ADMIN_ID, 'missing-offer')).toEqual({ kind: 'not-found' })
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

  it('re-checks admin scope when materialising an assigned urgent offer', async () => {
    await addOffer({
      id: 'assign-after-revoke',
      type: 'URGENT',
      status: 'OPEN',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await db.orm.public.AdminOccurrence.where({
      userId: ADMIN_ID,
      occurrenceId: primaryOccurrence.id,
      occurrenceYear: primaryOccurrence.year,
    }).deleteAll()

    const outcome = await exchanges.materialiseCycle({
      offerId: 'assign-after-revoke',
      secondParticipantId: TARGET_ID,
      origin: 'URGENT',
      adminUserId: ADMIN_ID,
    })

    expect(outcome).toEqual({ kind: 'forbidden' })
  })

  it('refuses urgent assignment materialisation after the admin is demoted', async () => {
    await addOffer({
      id: 'assign-after-demotion',
      type: 'URGENT',
      status: 'OPEN',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await db.orm.public.User.where({ id: ADMIN_ID }).update({ role: 'USER' })

    const outcome = await exchanges.materialiseCycle({
      offerId: 'assign-after-demotion',
      secondParticipantId: TARGET_ID,
      origin: 'URGENT',
      adminUserId: ADMIN_ID,
    })

    expect(outcome).toEqual({ kind: 'forbidden' })
  })

  it('regression #1180: lets a SUPERUSER materialise an urgent assignment outside any scope rows', async () => {
    await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.AdminCourse.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.User.where({ id: ADMIN_ID }).update({ role: 'SUPERUSER' })
    await addOffer({
      id: 'assign-super',
      type: 'URGENT',
      status: 'OPEN',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
    })

    const outcome = await exchanges.materialiseCycle({
      offerId: 'assign-super',
      secondParticipantId: TARGET_ID,
      origin: 'URGENT',
      adminUserId: ADMIN_ID,
    })

    expect(outcome.kind).toBe('created')
  })

  it('protects an approved exchange from revalidation, cancellation and withdrawal', async () => {
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: primaryClasses[0]!.id },
      { userId: TARGET_ID, classId: primaryClasses[1]!.id },
    ])
    await addOffer({
      id: 'approved-guard',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })

    const approved = await repository.acceptForAdmin(ADMIN_ID, 'approved-guard')
    expect(approved.kind).toBe('ok')
    if (approved.kind !== 'ok') return

    expect(
      await exchanges.revalidateCycle({
        offerId: 'approved-guard',
        cycleId: approved.cycle.id,
        invalidItems: [
          {
            userId: CREATOR_ID,
            occurrenceId: primaryOccurrence.id,
            occurrenceYear: primaryOccurrence.year,
            reason: 'No longer enrolled',
          },
        ],
        cancellationReason: 'Cycle cancelled because a move became invalid',
      }),
    ).toEqual({ kind: 'cycle-accepted' })
    expect(await exchanges.cancelOffer({ offerId: 'approved-guard', reason: 'Cancelled by admin' })).toEqual({
      kind: 'cycle-accepted',
    })
    expect(
      await exchanges.withdrawClaim({
        offerId: 'approved-guard',
        reason: 'Claim withdrawn by an admin',
        cycleId: approved.cycle.id,
      }),
    ).toEqual({ kind: 'cycle-accepted' })
    expect(await exchanges.findById('approved-guard')).toMatchObject({
      status: 'MATCHED',
      cycle: { status: 'PENDING', adminState: 'TREATED' },
    })
  })

  it('regression #1180: grants every occurrence of a course in AdminCourse scope', async () => {
    await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.AdminCourse.create({ userId: ADMIN_ID, courseId: secondOccurrence.courseId })
    await addOffer({
      id: 'primary-not-course-scoped',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-01-01T00:00:00Z',
    })
    await addOffer({
      id: 'course-scoped',
      type: 'URGENT',
      status: 'OPEN',
      occurrence: secondOccurrence,
      fromClassId: secondClasses[0]!.id,
      toClassId: secondClasses[0]!.id,
      createdAt: '2026-01-02T00:00:00Z',
    })

    const page = await repository.findForAdmin(ADMIN_ID, filters())
    expect(idsOf(page)).toContain('course-scoped')
    expect(idsOf(page)).not.toContain('primary-not-course-scoped')
    expect((await repository.getStatisticsForAdmin(ADMIN_ID)).total).toBeGreaterThanOrEqual(1)
    expect(await repository.resolveUrgentAssignmentTarget(ADMIN_ID, 'course-scoped')).toEqual({ kind: 'ok' })
  })

  it('regression #1180: lets a SUPERUSER read and decide every offer without scope rows', async () => {
    await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.AdminCourse.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.User.where({ id: ADMIN_ID }).update({ role: 'SUPERUSER' })
    await addOffer({
      id: 'super-in-scope',
      occurrence: primaryOccurrence,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
      createdAt: '2026-01-01T00:00:00Z',
    })
    await addOffer({
      id: 'super-out-of-scope',
      type: 'URGENT',
      status: 'MATCHED',
      occurrence: outOfScopeOccurrence,
      fromClassId: outOfScopeClasses[0]!.id,
      toClassId: outOfScopeClasses[0]!.id,
      createdAt: '2026-01-02T00:00:00Z',
      cycle: { status: 'PENDING', adminState: 'UNTREATED' },
    })

    const pageIds = idsOf(await repository.findForAdmin(ADMIN_ID, filters({ pageSize: 100 })))
    expect(pageIds).toContain('super-out-of-scope')
    expect(pageIds).toContain('super-in-scope')
    expect((await repository.getStatisticsForAdmin(ADMIN_ID)).total).toBeGreaterThanOrEqual(2)
    expect(marketplaceIdsOf(await repository.findMarketplaceForAdmin(ADMIN_ID, marketplaceFilters()))).toContain(
      'super-in-scope',
    )
    expect(await repository.rejectForAdmin(ADMIN_ID, 'super-out-of-scope')).toMatchObject({
      kind: 'ok',
      cycle: { adminState: 'REJECTED' },
    })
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
