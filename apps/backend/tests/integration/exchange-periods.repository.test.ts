import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { and } from '@prisma/orm-postgres/orm-client'
import { Temporal } from 'temporal-polyfill'

import { db } from '@/infrastructure/database/prisma'
import { createExchangePeriodsRepository } from '@/infrastructure/database/repositories/prisma-exchange-periods.repository'

import {
  createTestUsers,
  deleteTestUsers,
  describeDb,
  holdTransactionLock,
  listOccurrenceDetails,
  listOccurrenceRows,
  raceWithoutDeadlock,
  waitForLockWaiters,
  type OccurrenceDetails,
  type OccurrenceKey,
} from './support/db-test-utils'

// Exercises the real Prisma implementation of the exchange-period writes.
// Needs a seeded PostgreSQL database; run with `bun run test:db`.
const USER_ID = '900300001'

type Window = { startsAt: Date; endsAt: Date }

const window = (startsAt: string, endsAt: string): Window => ({
  startsAt: new Date(startsAt),
  endsAt: new Date(endsAt),
})

// Far-future windows keep the suite away from the demo periods (2026) and
// from each other. Every one is cleaned up by exact bounds, so an interrupted
// run cannot leak rows into the next one.
const PRIMARY = window('2035-03-01T00:00:00Z', '2035-03-10T00:00:00Z')
const INSIDE_PRIMARY = window('2035-03-02T00:00:00Z', '2035-03-09T00:00:00Z')
const SECOND = window('2035-03-20T00:00:00Z', '2035-03-31T00:00:00Z')
const BETWEEN = window('2035-03-11T00:00:00Z', '2035-03-15T00:00:00Z')
const OVERLAPS_SECOND = window('2035-03-15T00:00:00Z', '2035-03-25T00:00:00Z')
const NEXT = window('2035-04-01T00:00:00Z', '2035-04-15T00:00:00Z')
const PENDING = window('2035-05-01T00:00:00Z', '2035-05-31T00:00:00Z')
const COVERS_PENDING = window('2035-05-05T00:00:00Z', '2035-06-15T00:00:00Z')
const EXCLUDES_PENDING = window('2035-06-01T00:00:00Z', '2035-06-15T00:00:00Z')

const TEST_WINDOWS = [
  PRIMARY,
  INSIDE_PRIMARY,
  SECOND,
  BETWEEN,
  OVERLAPS_SECOND,
  NEXT,
  PENDING,
  COVERS_PENDING,
  EXCLUDES_PENDING,
]

const instant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime())

describeDb('exchange period repository writes against the database', () => {
  const periods = createExchangePeriodsRepository({ db })
  let occurrence: OccurrenceDetails
  let otherOccurrence: OccurrenceDetails
  let courseId: number
  let courseOccurrences: OccurrenceKey[]
  let missingCourseId: number

  beforeAll(async () => {
    const details = await listOccurrenceDetails()

    const [first, second] = details
    if (!first || !second) throw new Error('Run `bun run db:seed:demo` before the database tests')
    occurrence = first
    otherOccurrence = second

    // Course fan-out writes one period per occurrence row, so count every
    // (id, year) row — including the same Sigarra id in another year.
    const occurrenceRows = await listOccurrenceRows()
    const byCourse = new Map<number, OccurrenceKey[]>()
    for (const row of occurrenceRows) {
      const assigned = byCourse.get(row.courseId)
      const key = { id: row.id, year: row.year }
      if (assigned) assigned.push(key)
      else byCourse.set(row.courseId, [key])
    }

    const courseEntry = [...byCourse.entries()].find(([, rows]) => rows.length >= 2)
    if (!courseEntry) throw new Error('Seed a demo course with at least two occurrences')
    courseId = courseEntry[0]
    courseOccurrences = courseEntry[1]

    let candidate = 1
    while (byCourse.has(candidate)) candidate++
    missingCourseId = candidate
  })

  beforeEach(async () => {
    await deleteTestPeriods()
    await db.orm.public.EnrollmentRequest.where({ userId: USER_ID }).deleteAll()
    await db.orm.public.User.where({ id: USER_ID }).deleteAll()
    await createTestUsers([{ id: USER_ID, name: 'Exchange Period Test' }])
  })

  afterAll(async () => {
    await deleteTestPeriods()
    await db.orm.public.EnrollmentRequest.where({ userId: USER_ID }).deleteAll()
    await deleteTestUsers([USER_ID])
  })

  async function deleteTestPeriods(): Promise<void> {
    for (const bounds of TEST_WINDOWS) {
      await db.orm.public.ExchangePeriod.where({
        startsAt: instant(bounds.startsAt),
        endsAt: instant(bounds.endsAt),
      }).deleteAll()
    }
  }

  async function testWindowsOf(target: OccurrenceKey) {
    const windowKeys = new Set(TEST_WINDOWS.map((bounds) => `${bounds.startsAt.getTime()}:${bounds.endsAt.getTime()}`))
    return (await periods.findByOccurrence(target.id, target.year)).filter((period) =>
      windowKeys.has(`${period.startsAt.getTime()}:${period.endsAt.getTime()}`),
    )
  }

  async function courseTestWindows() {
    return (await Promise.all(courseOccurrences.map((target) => testWindowsOf(target)))).flat()
  }

  function holdOccurrenceLock(target: OccurrenceKey) {
    return holdTransactionLock(async (tx) => {
      await tx.orm.public.Occurrence.where((row) => and(row.id.eq(target.id), row.year.eq(target.year)))
        .forNoKeyUpdate()
        .select('id')
        .first()
    })
  }

  async function addPendingRequest(target: OccurrenceDetails, createdAt: Date): Promise<void> {
    const request = await db.orm.public.EnrollmentRequest.create({
      userId: USER_ID,
      status: 'PENDING',
      adminState: 'UNTREATED',
      createdAt: instant(createdAt),
    })
    await db.orm.public.EnrollmentRequestOption.createAll([
      {
        requestId: request.id,
        occurrenceId: target.id,
        occurrenceYear: target.year,
        enrolling: true,
      },
    ])
  }

  it('creates a period for an existing occurrence', async () => {
    const result = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })

    expect(result.kind).toBe('created')
    if (result.kind !== 'created') return
    expect(result.period).toMatchObject({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      startsAt: PRIMARY.startsAt,
      endsAt: PRIMARY.endsAt,
    })
    expect(await periods.findByOccurrence(occurrence.id, occurrence.year)).toContainEqual(result.period)
  })

  it('answers not-found for an occurrence that does not exist', async () => {
    expect(
      await periods.create({
        occurrenceId: 2147483647,
        occurrenceYear: 2035,
        ...PRIMARY,
      }),
    ).toEqual({ kind: 'not-found' })
  })

  it('rejects an overlapping period', async () => {
    const first = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })
    expect(first.kind).toBe('created')

    expect(
      await periods.create({
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        ...INSIDE_PRIMARY,
      }),
    ).toEqual({ kind: 'overlap' })
  })

  it('updates a period without treating itself as an overlap', async () => {
    const created = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })
    if (created.kind !== 'created') throw new Error('the create should succeed')

    const result = await periods.update({
      id: created.period.id,
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...INSIDE_PRIMARY,
    })

    expect(result.kind).toBe('updated')
    if (result.kind !== 'updated') return
    expect(result.period).toMatchObject({
      id: created.period.id,
      startsAt: INSIDE_PRIMARY.startsAt,
      endsAt: INSIDE_PRIMARY.endsAt,
    })
  })

  it('answers not-found when the period id and occurrence do not match', async () => {
    const created = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })
    if (created.kind !== 'created') throw new Error('the create should succeed')

    expect(
      await periods.update({
        id: created.period.id,
        occurrenceId: otherOccurrence.id,
        occurrenceYear: otherOccurrence.year,
        ...NEXT,
      }),
    ).toEqual({ kind: 'not-found' })
  })

  it('rejects an update that overlaps another period of the occurrence', async () => {
    const first = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })
    const second = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...SECOND,
    })
    if (first.kind !== 'created' || second.kind !== 'created') {
      throw new Error('both creates should succeed')
    }

    expect(
      await periods.update({
        id: first.period.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        ...OVERLAPS_SECOND,
      }),
    ).toEqual({ kind: 'overlap' })

    // A window that fits between the two periods still updates.
    expect(
      await periods.update({
        id: first.period.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        ...BETWEEN,
      }),
    ).toMatchObject({ kind: 'updated', period: { startsAt: BETWEEN.startsAt, endsAt: BETWEEN.endsAt } })
  })

  it('protects a period backed by a pending enrollment request', async () => {
    const created = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PENDING,
    })
    if (created.kind !== 'created') throw new Error('the create should succeed')
    await addPendingRequest(occurrence, new Date('2035-05-10T00:00:00Z'))

    expect(
      await periods.update({
        id: created.period.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        ...EXCLUDES_PENDING,
      }),
    ).toEqual({ kind: 'pending-requests' })

    // Moving the end while still covering the request is allowed.
    expect(
      await periods.update({
        id: created.period.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        ...COVERS_PENDING,
      }),
    ).toMatchObject({ kind: 'updated', period: { endsAt: COVERS_PENDING.endsAt } })

    expect(
      await periods.delete({
        id: created.period.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
      }),
    ).toEqual({ kind: 'pending-requests' })
  })

  it('does not let a decided option keep protecting a period while another option still waits', async () => {
    const created = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PENDING,
    })
    if (created.kind !== 'created') throw new Error('the create should succeed')

    const request = await db.orm.public.EnrollmentRequest.create({
      userId: USER_ID,
      status: 'PENDING',
      adminState: 'PARTIALLY_TREATED',
      createdAt: instant(new Date('2035-05-10T00:00:00Z')),
    })
    await db.orm.public.EnrollmentRequestOption.createAll([
      {
        requestId: request.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        enrolling: true,
        adminState: 'TREATED',
      },
      {
        requestId: request.id,
        occurrenceId: otherOccurrence.id,
        occurrenceYear: otherOccurrence.year,
        enrolling: true,
        adminState: 'UNTREATED',
      },
    ])

    expect(
      await periods.delete({
        id: created.period.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
      }),
    ).toMatchObject({ kind: 'deleted' })
  })

  it('deletes a period without pending requests', async () => {
    const created = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })
    if (created.kind !== 'created') throw new Error('the create should succeed')

    expect(
      await periods.delete({
        id: created.period.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
      }),
    ).toMatchObject({ kind: 'deleted', period: { id: created.period.id } })

    expect(await periods.findById(created.period.id)).toBeNull()
  })

  it('answers not-found when deleting a period that does not match the occurrence', async () => {
    const created = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })
    if (created.kind !== 'created') throw new Error('the create should succeed')

    expect(
      await periods.delete({
        id: created.period.id,
        occurrenceId: otherOccurrence.id,
        occurrenceYear: otherOccurrence.year,
      }),
    ).toEqual({ kind: 'not-found' })
  })

  it('serializes concurrent overlapping creates so only one period is stored', async () => {
    const holder = await holdOccurrenceLock(occurrence)
    const primary = periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })
    const inside = periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...INSIDE_PRIMARY,
    })

    await waitForLockWaiters(holder.xid, {
      minimum: 2,
      onTimeout: 'both period creates never blocked on the occurrence lock',
    })
    holder.release()
    const [, primaryOutcome, insideOutcome] = await raceWithoutDeadlock([holder.result, primary, inside] as const)

    expect([primaryOutcome.kind, insideOutcome.kind].sort()).toEqual(['created', 'overlap'])
    const winnerWindow = primaryOutcome.kind === 'created' ? PRIMARY : INSIDE_PRIMARY
    const winnerOutcome = primaryOutcome.kind === 'created' ? primaryOutcome : insideOutcome
    const loserOutcome = primaryOutcome.kind === 'created' ? insideOutcome : primaryOutcome
    expect(winnerOutcome.kind).toBe('created')
    if (winnerOutcome.kind !== 'created') return
    expect(loserOutcome).toEqual({ kind: 'overlap' })
    expect(await testWindowsOf(occurrence)).toEqual([
      expect.objectContaining({
        id: winnerOutcome.period.id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        startsAt: winnerWindow.startsAt,
        endsAt: winnerWindow.endsAt,
      }),
    ])
  })

  it('serializes a create racing an update that moves a period onto the same window', async () => {
    const existing = await periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...PRIMARY,
    })
    if (existing.kind !== 'created') throw new Error('the create should succeed')

    const holder = await holdOccurrenceLock(occurrence)
    const creating = periods.create({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...SECOND,
    })
    const updating = periods.update({
      id: existing.period.id,
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      ...SECOND,
    })

    await waitForLockWaiters(holder.xid, {
      minimum: 2,
      onTimeout: 'period create and update never both blocked on the occurrence lock',
    })
    holder.release()
    const [, createOutcome, updateOutcome] = await raceWithoutDeadlock([holder.result, creating, updating] as const)

    if (createOutcome.kind === 'created') {
      expect(updateOutcome).toEqual({ kind: 'overlap' })
      expect(await periods.findById(existing.period.id)).toMatchObject({
        id: existing.period.id,
        startsAt: PRIMARY.startsAt,
        endsAt: PRIMARY.endsAt,
      })
      const rows = await testWindowsOf(occurrence)
      expect(rows).toHaveLength(2)
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: existing.period.id,
            startsAt: PRIMARY.startsAt,
            endsAt: PRIMARY.endsAt,
          }),
          expect.objectContaining({
            id: createOutcome.period.id,
            startsAt: SECOND.startsAt,
            endsAt: SECOND.endsAt,
          }),
        ]),
      )
    } else {
      expect(createOutcome).toEqual({ kind: 'overlap' })
      expect(updateOutcome).toMatchObject({
        kind: 'updated',
        period: { id: existing.period.id, startsAt: SECOND.startsAt, endsAt: SECOND.endsAt },
      })
      expect(await periods.findById(existing.period.id)).toMatchObject({
        id: existing.period.id,
        startsAt: SECOND.startsAt,
        endsAt: SECOND.endsAt,
      })
      const rows = await testWindowsOf(occurrence)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        id: existing.period.id,
        startsAt: SECOND.startsAt,
        endsAt: SECOND.endsAt,
      })
    }
  })

  it('serializes concurrent overlapping course period writes', async () => {
    const firstOccurrence = courseOccurrences[0]!
    const holder = await holdOccurrenceLock(firstOccurrence)
    const primary = periods.createForCourse({ courseId, ...PRIMARY })
    const inside = periods.createForCourse({ courseId, ...INSIDE_PRIMARY })

    await waitForLockWaiters(holder.xid, {
      minimum: 2,
      onTimeout: 'both course period writes never blocked on the occurrence lock',
    })
    holder.release()
    const [, primaryOutcome, insideOutcome] = await raceWithoutDeadlock([holder.result, primary, inside] as const)

    expect([primaryOutcome.kind, insideOutcome.kind].sort()).toEqual(['created', 'overlap'])
    const winnerWindow = primaryOutcome.kind === 'created' ? PRIMARY : INSIDE_PRIMARY
    const winnerOutcome = primaryOutcome.kind === 'created' ? primaryOutcome : insideOutcome
    const loserOutcome = primaryOutcome.kind === 'created' ? insideOutcome : primaryOutcome
    expect(winnerOutcome.kind).toBe('created')
    if (winnerOutcome.kind !== 'created') return
    expect(winnerOutcome.periods).toHaveLength(courseOccurrences.length)
    expect(winnerOutcome.periods.map((period) => [period.occurrenceId, period.occurrenceYear])).toEqual(
      expect.arrayContaining(courseOccurrences.map((row) => [row.id, row.year])),
    )
    expect(loserOutcome.kind).toBe('overlap')
    if (loserOutcome.kind !== 'overlap') return
    expect(courseOccurrences).toContainEqual({ id: loserOutcome.occurrenceId, year: loserOutcome.occurrenceYear })

    const rows = await courseTestWindows()
    expect(rows).toHaveLength(courseOccurrences.length)
    expect(rows.map((row) => row.id).sort()).toEqual(winnerOutcome.periods.map((period) => period.id).sort())
    expect(
      rows.every(
        (row) =>
          row.startsAt.getTime() === winnerWindow.startsAt.getTime() &&
          row.endsAt.getTime() === winnerWindow.endsAt.getTime(),
      ),
    ).toBe(true)
  })

  it('serializes a course period write racing a single occurrence create', async () => {
    const firstOccurrence = courseOccurrences[0]!
    const holder = await holdOccurrenceLock(firstOccurrence)
    const single = periods.create({
      occurrenceId: firstOccurrence.id,
      occurrenceYear: firstOccurrence.year,
      ...PRIMARY,
    })
    const course = periods.createForCourse({ courseId, ...INSIDE_PRIMARY })

    await waitForLockWaiters(holder.xid, {
      minimum: 2,
      onTimeout: 'course and single period writes never both blocked on the occurrence lock',
    })
    holder.release()
    const [, singleOutcome, courseOutcome] = await raceWithoutDeadlock([holder.result, single, course] as const)

    const rows = await courseTestWindows()
    if (singleOutcome.kind === 'created') {
      expect(courseOutcome).toEqual({
        kind: 'overlap',
        occurrenceId: firstOccurrence.id,
        occurrenceYear: firstOccurrence.year,
      })
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        id: singleOutcome.period.id,
        occurrenceId: firstOccurrence.id,
        occurrenceYear: firstOccurrence.year,
        startsAt: PRIMARY.startsAt,
        endsAt: PRIMARY.endsAt,
      })
    } else {
      expect(singleOutcome).toEqual({ kind: 'overlap' })
      expect(courseOutcome.kind).toBe('created')
      if (courseOutcome.kind !== 'created') return
      expect(courseOutcome.periods).toHaveLength(courseOccurrences.length)
      expect(rows).toHaveLength(courseOccurrences.length)
      expect(rows.map((row) => row.id).sort()).toEqual(courseOutcome.periods.map((period) => period.id).sort())
      expect(
        rows.every(
          (row) =>
            row.startsAt.getTime() === INSIDE_PRIMARY.startsAt.getTime() &&
            row.endsAt.getTime() === INSIDE_PRIMARY.endsAt.getTime(),
        ),
      ).toBe(true)
    }
  })

  it('opens one period per occurrence of a course', async () => {
    const result = await periods.createForCourse({ courseId, ...PRIMARY })

    expect(result.kind).toBe('created')
    if (result.kind !== 'created') return
    expect(result.periods).toHaveLength(courseOccurrences.length)
    expect(result.periods.map((period) => [period.occurrenceId, period.occurrenceYear])).toEqual(
      expect.arrayContaining(courseOccurrences.map((row) => [row.id, row.year])),
    )
  })

  it('rejects a course window that overlaps one occurrence and creates nothing', async () => {
    const firstOccurrence = courseOccurrences[0]!
    const created = await periods.create({
      occurrenceId: firstOccurrence.id,
      occurrenceYear: firstOccurrence.year,
      ...PRIMARY,
    })
    if (created.kind !== 'created') throw new Error('the create should succeed')

    expect(await periods.createForCourse({ courseId, ...INSIDE_PRIMARY })).toEqual({
      kind: 'overlap',
      occurrenceId: firstOccurrence.id,
      occurrenceYear: firstOccurrence.year,
    })

    const insideRows = await db.orm.public.ExchangePeriod.where({
      startsAt: instant(INSIDE_PRIMARY.startsAt),
      endsAt: instant(INSIDE_PRIMARY.endsAt),
    }).all()
    expect(insideRows).toEqual([])
  })

  it('creates no periods for a course without occurrences', async () => {
    expect(await periods.createForCourse({ courseId: missingCourseId, ...PRIMARY })).toEqual({
      kind: 'created',
      periods: [],
    })
  })
})
