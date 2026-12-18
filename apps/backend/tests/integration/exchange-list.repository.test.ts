import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import type { ExchangeOfferStatus, ExchangeType, MarketplaceFilters } from '@/domain/ports/exchange.repository'
import { db } from '@/infrastructure/database/prisma'
import { createExchangeRepository } from '@/infrastructure/database/repositories/prisma-exchange.repository'

import {
  createTestUsers,
  deleteTestUsers,
  describeDb,
  listClasses,
  listOccurrenceDetails,
  type ClassRow,
  type OccurrenceDetails,
  type OccurrenceKey,
} from './support/db-test-utils'

// Exercises the real Prisma implementations of the two list queries:
// `findMarketplace` (browse) and `findForUser` (my exchanges). Needs a seeded
// PostgreSQL database; run with `bun run test:db`.
const VIEWER_ID = '900400001'
const CREATOR_ID = '900400002'
const TARGET_ID = '900400003'
const OTHER_ID = '900400004'
const TEST_USER_IDS = [VIEWER_ID, CREATOR_ID, TARGET_ID, OTHER_ID]

type OfferInput = {
  id: string
  creatorId?: string
  targetUserId?: string | null
  type?: ExchangeType
  status?: ExchangeOfferStatus
  message?: string | null
  createdAt?: string
  occurrence?: OccurrenceDetails
  fromClassId: number
  toClassId: number
}

describeDb('exchange list queries against the database', () => {
  const exchanges = createExchangeRepository({ db })
  let primaryOccurrence: OccurrenceDetails
  let otherOccurrence: OccurrenceDetails
  let primaryClasses: ClassRow[]
  let otherClasses: ClassRow[]
  let primaryAcronym: string

  const occurrenceKey = (occurrence: OccurrenceKey) => `${occurrence.id}:${occurrence.year}`

  const required = <T>(candidate: T | undefined, message: string): T => {
    if (candidate === undefined) throw new Error(message)
    return candidate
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
    const classesOf = (occurrence: OccurrenceKey) => classesByOccurrence.get(occurrenceKey(occurrence)) ?? []

    // The demo seeder leaves a few offers behind. Pick class-bearing
    // occurrences no seeded offer cites (by id, since the filters only carry
    // ids), so `findMarketplace` can only see the offers this suite creates.
    const offerRows = await db.orm.public.ExchangeRequest.select('occurrenceId').all()
    const offerOccurrenceIds = new Set(offerRows.map((row) => row.occurrenceId))

    primaryOccurrence = required(
      occurrences.find((occurrence) => classesOf(occurrence).length >= 2 && !offerOccurrenceIds.has(occurrence.id)),
      'Seed a demo occurrence with at least two classes and no offers',
    )
    otherOccurrence = required(
      occurrences.find(
        (occurrence) =>
          occurrence.id !== primaryOccurrence.id &&
          classesOf(occurrence).length >= 1 &&
          !offerOccurrenceIds.has(occurrence.id),
      ),
      'Seed a second occurrence with a class and no offers',
    )
    primaryClasses = classesOf(primaryOccurrence)
    otherClasses = classesOf(otherOccurrence)

    const unit = await db.orm.public.CourseUnit.where({ id: primaryOccurrence.courseUnitId }).select('acronym').first()
    primaryAcronym = required(unit?.acronym, 'The seeded occurrence has no course unit acronym')
  })

  beforeEach(async () => {
    await db.orm.public.ExchangeRequest.where((request) => request.creatorId.in(TEST_USER_IDS)).deleteAll()
    await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in(TEST_USER_IDS)).deleteAll()
    await db.orm.public.User.where((user) => user.id.in(TEST_USER_IDS)).deleteAll()
    await createTestUsers([
      { id: VIEWER_ID, name: 'Viewer Test' },
      { id: CREATOR_ID, name: 'Creator Test' },
      { id: TARGET_ID, name: 'Target Test' },
      { id: OTHER_ID, name: 'Other Test' },
    ])
  })

  afterAll(async () => {
    await db.orm.public.ExchangeRequest.where((request) => request.creatorId.in(TEST_USER_IDS)).deleteAll()
    await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in(TEST_USER_IDS)).deleteAll()
    await deleteTestUsers(TEST_USER_IDS)
  })

  async function addOffer({
    id,
    creatorId = CREATOR_ID,
    targetUserId = null,
    type = 'MARKETPLACE',
    status = 'OPEN',
    message = null,
    createdAt = '2026-01-01T00:00:00Z',
    occurrence = primaryOccurrence,
    fromClassId,
    toClassId,
  }: OfferInput): Promise<void> {
    await db.orm.public.ExchangeRequest.create({
      id,
      creatorId,
      targetUserId,
      type,
      status,
      message,
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      fromClassId,
      toClassId,
      createdAt: Temporal.Instant.from(createdAt),
    })
  }

  const marketplaceFilters = (overrides: Partial<MarketplaceFilters> = {}): MarketplaceFilters => ({
    viewerId: VIEWER_ID,
    onlyTakeable: false,
    status: 'OPEN',
    occurrenceId: undefined,
    // Keep the seeded offers out of every assertion.
    occurrenceIds: [primaryOccurrence.id, otherOccurrence.id],
    fromClassNames: {},
    page: 1,
    limit: 10,
    ...overrides,
  })

  it('lists other students open marketplace offers with the creator name', async () => {
    await addOffer({
      id: 'own',
      creatorId: VIEWER_ID,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'theirs',
      creatorId: CREATOR_ID,
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'urgent',
      creatorId: CREATOR_ID,
      type: 'URGENT',
      message: 'Work schedule',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'cancelled',
      creatorId: CREATOR_ID,
      status: 'CANCELLED',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })

    const page = await exchanges.findMarketplace(marketplaceFilters())

    expect(page.data.map((offer) => offer.id)).toEqual(['theirs'])
    expect(page.data[0]).toMatchObject({
      creator: { id: CREATOR_ID, name: 'Creator Test' },
      status: 'OPEN',
      occurrenceId: primaryOccurrence.id,
      occurrenceYear: primaryOccurrence.year,
    })
  })

  it('only lists offers the viewer can take when onlyTakeable is set', async () => {
    await db.orm.public.Enrollment.create({ userId: VIEWER_ID, classId: primaryClasses[1]!.id })
    await addOffer({
      id: 'takeable',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'not-takeable',
      occurrence: otherOccurrence,
      fromClassId: otherClasses[0]!.id,
      toClassId: otherClasses[0]!.id,
    })

    const takeable = await exchanges.findMarketplace(marketplaceFilters({ onlyTakeable: true }))
    const all = await exchanges.findMarketplace(marketplaceFilters({ onlyTakeable: false }))

    expect(takeable.data.map((offer) => offer.id)).toEqual(['takeable'])
    expect(all.data.map((offer) => offer.id).sort()).toEqual(['not-takeable', 'takeable'])
  })

  it('filters by one occurrence and by a list of occurrence ids', async () => {
    await addOffer({ id: 'primary', fromClassId: primaryClasses[0]!.id, toClassId: primaryClasses[1]!.id })
    await addOffer({
      id: 'other',
      occurrence: otherOccurrence,
      fromClassId: otherClasses[0]!.id,
      toClassId: otherClasses[0]!.id,
    })

    const one = await exchanges.findMarketplace(marketplaceFilters({ occurrenceId: primaryOccurrence.id }))
    const many = await exchanges.findMarketplace(marketplaceFilters({ occurrenceIds: [otherOccurrence.id] }))

    expect(one.data.map((offer) => offer.id)).toEqual(['primary'])
    expect(many.data.map((offer) => offer.id)).toEqual(['other'])
  })

  it('filters by course-unit acronym and from-class name', async () => {
    await addOffer({ id: 'match', fromClassId: primaryClasses[0]!.id, toClassId: primaryClasses[1]!.id })
    await addOffer({ id: 'miss', fromClassId: primaryClasses[1]!.id, toClassId: primaryClasses[0]!.id })

    const onlyFirst = await exchanges.findMarketplace(
      marketplaceFilters({ fromClassNames: { [primaryAcronym]: [primaryClasses[0]!.name] } }),
    )
    const noneMatch = await exchanges.findMarketplace(
      marketplaceFilters({ fromClassNames: { [primaryAcronym]: ['CLASS-NOT-IN-CATALOG'] } }),
    )
    const otherAcronym = await exchanges.findMarketplace(
      marketplaceFilters({ fromClassNames: { 'ZZZ-NOT-A-REAL-ACRONYM': ['anything'] } }),
    )

    expect(onlyFirst.data.map((offer) => offer.id)).toEqual(['match'])
    expect(noneMatch.data).toEqual([])
    expect(otherAcronym.data.map((offer) => offer.id).sort()).toEqual(['match', 'miss'])
  })

  it('orders marketplace offers newest first and paginates', async () => {
    await addOffer({
      id: 'offer-a',
      createdAt: '2026-01-01T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'offer-b',
      createdAt: '2026-01-02T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'offer-c',
      createdAt: '2026-01-03T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })

    const first = await exchanges.findMarketplace(marketplaceFilters({ page: 1, limit: 2 }))
    const second = await exchanges.findMarketplace(marketplaceFilters({ page: 2, limit: 2 }))
    const beyond = await exchanges.findMarketplace(marketplaceFilters({ page: 3, limit: 2 }))

    expect(first.data.map((offer) => offer.id)).toEqual(['offer-c', 'offer-b'])
    expect(first).toMatchObject({ current: 1, hasNext: true, hasPrevious: false })
    expect(second.data.map((offer) => offer.id)).toEqual(['offer-a'])
    expect(second).toMatchObject({ current: 2, hasNext: false, hasPrevious: true })
    expect(beyond.data).toEqual([])
  })

  it('lists the offers a user sent, received or is involved in', async () => {
    await addOffer({
      id: 'sent-open',
      creatorId: VIEWER_ID,
      createdAt: '2026-01-01T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'received-open',
      creatorId: CREATOR_ID,
      targetUserId: VIEWER_ID,
      type: 'URGENT',
      message: 'Overlap',
      createdAt: '2026-01-02T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'sent-matched',
      creatorId: VIEWER_ID,
      targetUserId: TARGET_ID,
      type: 'URGENT',
      status: 'MATCHED',
      message: 'Overlap',
      createdAt: '2026-01-03T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'unrelated',
      creatorId: OTHER_ID,
      targetUserId: TARGET_ID,
      type: 'DIRECT',
      createdAt: '2026-01-04T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })

    const all = await exchanges.findForUser(VIEWER_ID, { role: 'all', page: 1, limit: 10 })
    const sent = await exchanges.findForUser(VIEWER_ID, { role: 'sent', page: 1, limit: 10 })
    const received = await exchanges.findForUser(VIEWER_ID, { role: 'received', page: 1, limit: 10 })

    expect(all.data.map((offer) => offer.id)).toEqual(['sent-matched', 'received-open', 'sent-open'])
    expect(sent.data.map((offer) => offer.id)).toEqual(['sent-matched', 'sent-open'])
    expect(received.data.map((offer) => offer.id)).toEqual(['received-open'])
    expect(all.data.every((offer) => offer.cycle === null)).toBe(true)
  })

  it('filters a user offers by status and type, and paginates', async () => {
    await addOffer({
      id: 'open-marketplace',
      creatorId: VIEWER_ID,
      createdAt: '2026-01-01T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'matched-urgent',
      creatorId: VIEWER_ID,
      type: 'URGENT',
      status: 'MATCHED',
      message: 'Overlap',
      createdAt: '2026-01-02T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })
    await addOffer({
      id: 'open-urgent',
      creatorId: VIEWER_ID,
      type: 'URGENT',
      message: 'Overlap',
      createdAt: '2026-01-03T00:00:00Z',
      fromClassId: primaryClasses[0]!.id,
      toClassId: primaryClasses[1]!.id,
    })

    const matched = await exchanges.findForUser(VIEWER_ID, {
      role: 'sent',
      status: 'MATCHED',
      page: 1,
      limit: 10,
    })
    const urgent = await exchanges.findForUser(VIEWER_ID, { role: 'sent', type: 'URGENT', page: 1, limit: 10 })
    const first = await exchanges.findForUser(VIEWER_ID, { role: 'sent', page: 1, limit: 2 })
    const second = await exchanges.findForUser(VIEWER_ID, { role: 'sent', page: 2, limit: 2 })

    expect(matched.data.map((offer) => offer.id)).toEqual(['matched-urgent'])
    expect(urgent.data.map((offer) => offer.id)).toEqual(['open-urgent', 'matched-urgent'])
    expect(first.data.map((offer) => offer.id)).toEqual(['open-urgent', 'matched-urgent'])
    expect(first).toMatchObject({ current: 1, hasNext: true, hasPrevious: false })
    expect(second.data.map((offer) => offer.id)).toEqual(['open-marketplace'])
    expect(second).toMatchObject({ current: 2, hasNext: false, hasPrevious: true })
  })
})
