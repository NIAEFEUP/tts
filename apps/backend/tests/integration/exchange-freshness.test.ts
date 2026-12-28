import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import type { AuthUser } from '@/core/auth/user'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'
import { db } from '@/infrastructure/database/prisma'
import { createApp } from '@/main'

import { createFakeSessions, createTestAuthConfig } from '../interface/routes/support/auth-test-utils'
import { createRequester } from '../interface/routes/support/http-test-utils'
import {
  createTestUsers,
  deleteTestUsers,
  describeDb,
  listClasses,
  listOccurrenceDetails,
  type ClassRow,
  type OccurrenceDetails,
} from './support/db-test-utils'

// End-to-end exchange freshness coverage against the real Prisma repositories:
// a Sigarra change after an offer/claim must reject the next action with 409
// and leave every exchange, cycle, item and enrollment row untouched.
const CREATOR_ID = '900600001'
const CLAIMER_ID = '900600002'
const CREATOR: AuthUser = { id: CREATOR_ID, name: 'Freshness Creator', email: null, role: 'USER' }
const CLAIMER: AuthUser = { id: CLAIMER_ID, name: 'Freshness Claimer', email: null, role: 'USER' }
const TEST_USER_IDS = [CREATOR_ID, CLAIMER_ID]

// Unique bounds keep this suite's period independent from the other exchange
// integration suites, which also create far-future periods.
const PERIOD_STARTS_AT = Temporal.Instant.from('2001-01-01T00:00:00Z')
const PERIOD_ENDS_AT = Temporal.Instant.from('2099-01-01T00:00:00Z')

const freshOf = (classRow: ClassRow): ScheduleEnrollment => ({
  occurrenceId: classRow.occurrenceId,
  occurrenceYear: classRow.occurrenceYear,
  className: classRow.name,
})

describeDb('exchange enrollment freshness against the database', () => {
  let occurrence: OccurrenceDetails
  let fromClass: ClassRow
  let toClass: ClassRow
  let freshByUser: Record<string, ScheduleEnrollment[]> = {}
  let pausedFetch: { entered: () => void; waiting: Promise<void> } | undefined

  const scheduleSync: ScheduleSync = {
    fetchEnrollments: async (userId) => {
      const fresh = freshByUser[userId] ?? []
      const gate = pausedFetch
      if (gate) {
        pausedFetch = undefined
        gate.entered()
        await gate.waiting
      }
      return fresh
    },
  }

  /** Captures the next Sigarra freshness response and pauses until released. */
  function pauseNextFreshnessFetch(): { entered: Promise<void>; release: () => void } {
    let markEntered!: () => void
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve
    })
    let release!: () => void
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    pausedFetch = { entered: markEntered, waiting }
    return { entered, release }
  }

  const creatorApp = createApp({
    auth: { config: createTestAuthConfig() },
    scheduleSync,
    repositories: { sessionRepository: createFakeSessions(CREATOR) },
  })
  const claimerApp = createApp({
    auth: { config: createTestAuthConfig() },
    scheduleSync,
    repositories: { sessionRepository: createFakeSessions(CLAIMER) },
  })
  const creator = createRequester(creatorApp)
  const claimer = createRequester(claimerApp)

  async function removeTestOffers(): Promise<void> {
    const offers = await db.orm.public.ExchangeRequest.where((request) => request.creatorId.in(TEST_USER_IDS))
      .select('id')
      .all()
    if (offers.length === 0) return

    const sources = await db.orm.public.ExchangeCycleSource.where((source) =>
      source.requestId.in(offers.map((offer) => offer.id)),
    )
      .select('cycleId')
      .all()
    if (sources.length > 0) {
      await db.orm.public.ExchangeCycle.where((cycle) =>
        cycle.id.in(sources.map((source) => source.cycleId)),
      ).deleteAll()
    }
    await db.orm.public.ExchangeRequest.where((request) => request.creatorId.in(TEST_USER_IDS)).deleteAll()
  }

  async function removeTestData(): Promise<void> {
    await removeTestOffers()
    await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in(TEST_USER_IDS)).deleteAll()
    await db.orm.public.ExchangePeriod.where({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      startsAt: PERIOD_STARTS_AT,
      endsAt: PERIOD_ENDS_AT,
    }).deleteAll()
    await deleteTestUsers(TEST_USER_IDS)
  }

  async function enrollmentsOfTestUsers() {
    const rows = await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in(TEST_USER_IDS))
      .select('userId', 'classId')
      .all()
    return rows.sort((a, b) => a.userId.localeCompare(b.userId) || a.classId - b.classId)
  }

  beforeAll(async () => {
    const occurrences = await listOccurrenceDetails()
    const classes = await listClasses()
    const classesByOccurrence = new Map<string, ClassRow[]>()
    for (const classRow of classes) {
      const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
      const list = classesByOccurrence.get(key) ?? []
      list.push(classRow)
      classesByOccurrence.set(key, list)
    }

    const offeredOccurrences = new Set(
      (await db.orm.public.ExchangeRequest.select('occurrenceId').all()).map((row) => row.occurrenceId),
    )
    const candidate = occurrences.find(
      (row) => !offeredOccurrences.has(row.id) && (classesByOccurrence.get(`${row.id}:${row.year}`)?.length ?? 0) >= 2,
    )
    if (!candidate) throw new Error('Seed a clean demo occurrence with at least two classes')
    const pair = classesByOccurrence.get(`${candidate.id}:${candidate.year}`)!
    occurrence = candidate
    fromClass = pair[0]!
    toClass = pair[1]!

    await removeTestData()
    await createTestUsers([
      { id: CREATOR_ID, name: CREATOR.name },
      { id: CLAIMER_ID, name: CLAIMER.name },
    ])
    await db.orm.public.ExchangePeriod.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      startsAt: PERIOD_STARTS_AT,
      endsAt: PERIOD_ENDS_AT,
    })
  })

  beforeEach(async () => {
    pausedFetch = undefined
    await removeTestOffers()
    await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in(TEST_USER_IDS)).deleteAll()
    await db.orm.public.Enrollment.createAll([
      { userId: CREATOR_ID, classId: fromClass.id },
      { userId: CLAIMER_ID, classId: toClass.id },
    ])
    freshByUser = {
      [CREATOR_ID]: [freshOf(fromClass)],
      [CLAIMER_ID]: [freshOf(toClass)],
    }
  })

  afterAll(removeTestData)

  async function createOffer(): Promise<string> {
    const response = await creator.post('/v1/exchanges', {
      body: {
        type: 'MARKETPLACE',
        items: [
          {
            occurrenceId: occurrence.id,
            occurrenceYear: occurrence.year,
            fromClassId: fromClass.id,
            toClassId: toClass.id,
          },
        ],
      },
    })
    expect(response.status).toBe(201)
    return (response.body as { id: string }).id
  }

  it('rejects acceptance after a participant class changes in Sigarra and leaves every row untouched', async () => {
    const offerId = await createOffer()
    const claimed = await claimer.post(`/v1/exchanges/${offerId}/claim`)
    expect(claimed.status).toBe(201)
    const cycleId = (claimed.body as { id: string }).id

    const enrollmentsBefore = await enrollmentsOfTestUsers()
    freshByUser = { [CREATOR_ID]: [], [CLAIMER_ID]: [freshOf(toClass)] }

    const accepted = await creator.post(`/v1/exchanges/${offerId}/accept?cycleId=${cycleId}`)

    expect(accepted.status).toBe(409)
    expect(accepted.body).toMatchObject({ code: 'exchange-enrollment-stale' })

    const offer = await db.orm.public.ExchangeRequest.where({ id: offerId }).select('status', 'targetUserId').first()
    expect(offer).toEqual({ status: 'MATCHED', targetUserId: CLAIMER_ID })

    const cycle = await db.orm.public.ExchangeCycle.where({ id: cycleId })
      .select('status', 'adminState', 'lastValidatedAt')
      .first()
    expect(cycle).toEqual({ status: 'PENDING', adminState: 'UNTREATED', lastValidatedAt: null })

    const items = await db.orm.public.ExchangeItem.where({ cycleId })
      .select('userId', 'status', 'acceptedAt', 'statusReason')
      .all()
    expect(items).toHaveLength(2)
    expect(
      items.every((item) => item.status === 'PENDING' && item.acceptedAt === null && item.statusReason === null),
    ).toBe(true)
    expect(await enrollmentsOfTestUsers()).toEqual(enrollmentsBefore)
  })

  it('rejects a stale claim without creating a cycle or changing the offer', async () => {
    const offerId = await createOffer()
    const enrollmentsBefore = await enrollmentsOfTestUsers()
    freshByUser = { [CREATOR_ID]: [freshOf(fromClass)], [CLAIMER_ID]: [] }

    const claimed = await claimer.post(`/v1/exchanges/${offerId}/claim`)

    expect(claimed.status).toBe(409)
    expect(claimed.body).toMatchObject({ code: 'exchange-enrollment-stale' })

    const offer = await db.orm.public.ExchangeRequest.where({ id: offerId }).select('status', 'targetUserId').first()
    expect(offer).toEqual({ status: 'OPEN', targetUserId: null })
    expect(await db.orm.public.ExchangeCycleSource.where({ requestId: offerId }).select('cycleId').all()).toEqual([])
    expect(await enrollmentsOfTestUsers()).toEqual(enrollmentsBefore)
  })

  it('rejects a stale revalidation verdict after a concurrent acceptance commits', async () => {
    const offerId = await createOffer()
    const claimed = await claimer.post(`/v1/exchanges/${offerId}/claim`)
    expect(claimed.status).toBe(201)
    const cycleId = (claimed.body as { id: string }).id

    const firstAccept = await creator.post(`/v1/exchanges/${offerId}/accept?cycleId=${cycleId}`)
    expect(firstAccept.status).toBe(200)

    const gate = pauseNextFreshnessFetch()
    const revalidating = creator.post(`/v1/exchanges/${offerId}/revalidate?cycleId=${cycleId}`)
    await gate.entered

    const secondAccept = await claimer.post(`/v1/exchanges/${offerId}/accept?cycleId=${cycleId}`)
    expect(secondAccept.status).toBe(200)

    const offerBefore = await db.orm.public.ExchangeRequest.where({ id: offerId })
      .select('status', 'targetUserId')
      .first()
    const cycleBefore = await db.orm.public.ExchangeCycle.where({ id: cycleId })
      .select('status', 'adminState', 'lastValidatedAt')
      .first()
    const itemsBefore = await db.orm.public.ExchangeItem.where({ cycleId })
      .select('userId', 'status', 'acceptedAt', 'statusReason')
      .all()
    const enrollmentsBefore = await enrollmentsOfTestUsers()
    expect(offerBefore).toEqual({ status: 'MATCHED', targetUserId: CLAIMER_ID })
    expect(cycleBefore).toEqual({ status: 'ACCEPTED', adminState: 'UNTREATED', lastValidatedAt: null })
    expect(itemsBefore).toHaveLength(2)
    expect(itemsBefore.every((item) => item.status === 'ACCEPTED' && item.acceptedAt !== null)).toBe(true)

    gate.release()
    const response = await revalidating

    expect(response.status).toBe(409)
    expect(response.body).toMatchObject({ code: 'cycle-accepted' })
    expect(await db.orm.public.ExchangeRequest.where({ id: offerId }).select('status', 'targetUserId').first()).toEqual(
      offerBefore,
    )
    expect(
      await db.orm.public.ExchangeCycle.where({ id: cycleId })
        .select('status', 'adminState', 'lastValidatedAt')
        .first(),
    ).toEqual(cycleBefore)
    expect(
      await db.orm.public.ExchangeItem.where({ cycleId })
        .select('userId', 'status', 'acceptedAt', 'statusReason')
        .all(),
    ).toEqual(itemsBefore)
    expect(await enrollmentsOfTestUsers()).toEqual(enrollmentsBefore)
  })

  it('rejects a stale revalidation verdict after a concurrent cancellation commits', async () => {
    const offerId = await createOffer()
    const claimed = await claimer.post(`/v1/exchanges/${offerId}/claim`)
    expect(claimed.status).toBe(201)
    const cycleId = (claimed.body as { id: string }).id
    freshByUser = { [CREATOR_ID]: [], [CLAIMER_ID]: [freshOf(toClass)] }

    const gate = pauseNextFreshnessFetch()
    const revalidating = creator.post(`/v1/exchanges/${offerId}/revalidate?cycleId=${cycleId}`)
    await gate.entered

    const cancelled = await creator.del(`/v1/exchanges/${offerId}`)
    expect(cancelled.status).toBe(200)

    const offerBefore = await db.orm.public.ExchangeRequest.where({ id: offerId })
      .select('status', 'targetUserId')
      .first()
    const cycleBefore = await db.orm.public.ExchangeCycle.where({ id: cycleId })
      .select('status', 'adminState', 'lastValidatedAt')
      .first()
    const itemsBefore = await db.orm.public.ExchangeItem.where({ cycleId })
      .select('userId', 'status', 'acceptedAt', 'statusReason')
      .all()
    const enrollmentsBefore = await enrollmentsOfTestUsers()
    expect(offerBefore).toEqual({ status: 'CANCELLED', targetUserId: CLAIMER_ID })
    expect(cycleBefore).toEqual({ status: 'CANCELLED', adminState: 'UNTREATED', lastValidatedAt: null })
    expect(itemsBefore).toHaveLength(2)
    expect(
      itemsBefore.every(
        (item) => item.status === 'CANCELLED' && item.statusReason === 'Cancelled by the offer creator',
      ),
    ).toBe(true)

    gate.release()
    const response = await revalidating

    expect(response.status).toBe(409)
    expect(response.body).toMatchObject({ code: 'no-pending-cycle' })
    expect(await db.orm.public.ExchangeRequest.where({ id: offerId }).select('status', 'targetUserId').first()).toEqual(
      offerBefore,
    )
    expect(
      await db.orm.public.ExchangeCycle.where({ id: cycleId })
        .select('status', 'adminState', 'lastValidatedAt')
        .first(),
    ).toEqual(cycleBefore)
    expect(
      await db.orm.public.ExchangeItem.where({ cycleId })
        .select('userId', 'status', 'acceptedAt', 'statusReason')
        .all(),
    ).toEqual(itemsBefore)
    expect(await enrollmentsOfTestUsers()).toEqual(enrollmentsBefore)
  })
})
