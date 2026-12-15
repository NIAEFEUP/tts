import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import type { CatalogOccurrence, OccurrenceSchedule } from '@/domain/ports/catalog-class-sync'
import { createCatalogClassStore } from '@/infrastructure/database/repositories/prisma-catalog-class.store'
import { db } from '@/infrastructure/database/prisma'

import { describeDb, listOccurrenceDetails } from './support/db-test-utils'

const TEST_ID = 900001069
const TEST_YEAR = 1900
const SLOT_ID = 900001069
const PROFESSOR_ID = 900001069
const CLASS_NAME = 'ZZSTATE1069'

const occurrence: CatalogOccurrence = { id: TEST_ID, year: TEST_YEAR, courseId: 0, semester: 1 }

const schedule: OccurrenceSchedule = {
  lessons: [
    {
      id: SLOT_ID,
      lessonType: 'TP',
      dayOfWeek: 1,
      startMinute: 480,
      durationMin: 120,
      location: 'B101',
      classNames: [CLASS_NAME],
      professors: [{ id: PROFESSOR_ID, acronym: 'ZZS', name: 'Sync State Professor' }],
    },
  ],
}

function toInstant(date: Date): Temporal.Instant {
  return Temporal.Instant.fromEpochMilliseconds(date.getTime())
}

describeDb('catalog class sync state', () => {
  const store = createCatalogClassStore({ db })
  let courseUnitId = 0
  let courseId = 0

  async function cleanup() {
    await db.orm.public.SlotClass.where({ slotId: SLOT_ID }).deleteAll()
    await db.orm.public.SlotProfessor.where({ slotId: SLOT_ID }).deleteAll()
    await db.orm.public.ScheduleSlot.where({ id: SLOT_ID }).deleteAll()
    await db.orm.public.Professor.where({ id: PROFESSOR_ID }).deleteAll()
    await db.orm.public.Class.where({ occurrenceId: TEST_ID, occurrenceYear: TEST_YEAR }).deleteAll()
    await db.orm.public.Occurrence.where({ id: TEST_ID, year: TEST_YEAR }).deleteAll()
  }

  beforeAll(async () => {
    const [base] = await listOccurrenceDetails()
    if (!base) throw new Error('Run `bun run db:seed:demo` before the database tests')
    courseUnitId = base.courseUnitId
    courseId = base.courseId
    occurrence.courseId = courseId
    await cleanup()
  })

  beforeEach(async () => {
    await cleanup()
    await db.orm.public.Occurrence.create({
      id: TEST_ID,
      year: TEST_YEAR,
      courseUnitId,
      courseId,
      semester: 1,
      ects: 6,
      url: `https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=${TEST_ID}`,
      classesSyncedAt: null,
      classesSyncAttemptedAt: null,
      classesSyncLockedUntil: null,
    })
  })

  afterAll(cleanup)

  it('round-trips the freshness timestamps and returns null for a missing occurrence', async () => {
    const syncedAt = new Date('2026-12-15T10:00:00.000Z')
    const attemptedAt = new Date('2026-12-15T11:00:00.000Z')
    const lockedUntil = new Date('2026-12-15T12:00:00.000Z')

    await db.orm.public.Occurrence.where({ id: TEST_ID, year: TEST_YEAR }).update({
      classesSyncedAt: toInstant(syncedAt),
      classesSyncAttemptedAt: toInstant(attemptedAt),
      classesSyncLockedUntil: toInstant(lockedUntil),
    })

    expect(await store.getSyncState(TEST_ID, TEST_YEAR)).toEqual({
      occurrence: { id: TEST_ID, year: TEST_YEAR, courseId, semester: 1 },
      classesSyncedAt: syncedAt,
      classesSyncAttemptedAt: attemptedAt,
      classesSyncLockedUntil: lockedUntil,
    })
    expect(await store.getSyncState(TEST_ID + 1, TEST_YEAR)).toBeNull()
  })

  it('claims a free lease only once', async () => {
    const lockedUntil = new Date('2099-01-01T00:00:00.000Z')

    expect(await store.claimSync(TEST_ID, TEST_YEAR, lockedUntil)).toBe(true)
    expect(await store.claimSync(TEST_ID, TEST_YEAR, new Date('2099-02-01T00:00:00.000Z'))).toBe(false)

    const state = await store.getSyncState(TEST_ID, TEST_YEAR)
    expect(state?.classesSyncLockedUntil).toEqual(lockedUntil)
  })

  it('claims again after the lease is released', async () => {
    const first = new Date('2099-01-01T00:00:00.000Z')
    const second = new Date('2099-02-01T00:00:00.000Z')

    expect(await store.claimSync(TEST_ID, TEST_YEAR, first)).toBe(true)
    await store.releaseSync(TEST_ID, TEST_YEAR, first)
    expect(await store.claimSync(TEST_ID, TEST_YEAR, second)).toBe(true)

    expect((await store.getSyncState(TEST_ID, TEST_YEAR))?.classesSyncLockedUntil).toEqual(second)
  })

  it('reclaims an expired lease', async () => {
    const expired = new Date('2000-01-01T00:00:00.000Z')
    const fresh = new Date('2099-01-01T00:00:00.000Z')
    await db.orm.public.Occurrence.where({ id: TEST_ID, year: TEST_YEAR }).update({
      classesSyncLockedUntil: toInstant(expired),
    })

    expect(await store.claimSync(TEST_ID, TEST_YEAR, fresh)).toBe(true)
    expect((await store.getSyncState(TEST_ID, TEST_YEAR))?.classesSyncLockedUntil).toEqual(fresh)
  })

  it('only clears the matching lease in finishSync and stamps the attempt', async () => {
    const lease = new Date('2099-01-01T00:00:00.000Z')
    const otherLease = new Date('2099-02-01T00:00:00.000Z')
    const attemptedAt = new Date('2026-12-15T11:00:00.000Z')

    await store.claimSync(TEST_ID, TEST_YEAR, lease)
    await store.finishSync(TEST_ID, TEST_YEAR, otherLease, attemptedAt)

    let state = await store.getSyncState(TEST_ID, TEST_YEAR)
    expect(state?.classesSyncLockedUntil).toEqual(lease)
    expect(state?.classesSyncAttemptedAt).toBeNull()

    await store.finishSync(TEST_ID, TEST_YEAR, lease, attemptedAt)
    state = await store.getSyncState(TEST_ID, TEST_YEAR)
    expect(state?.classesSyncLockedUntil).toBeNull()
    expect(state?.classesSyncAttemptedAt).toEqual(attemptedAt)
  })

  it('only clears the matching lease in releaseSync', async () => {
    const lease = new Date('2099-01-01T00:00:00.000Z')
    const otherLease = new Date('2099-02-01T00:00:00.000Z')

    await store.claimSync(TEST_ID, TEST_YEAR, lease)
    await store.releaseSync(TEST_ID, TEST_YEAR, otherLease)
    expect((await store.getSyncState(TEST_ID, TEST_YEAR))?.classesSyncLockedUntil).toEqual(lease)

    await store.releaseSync(TEST_ID, TEST_YEAR, lease)
    expect((await store.getSyncState(TEST_ID, TEST_YEAR))?.classesSyncLockedUntil).toBeNull()
  })

  it('rejects applySchedule when the supplied lease does not match and writes nothing', async () => {
    const lease = new Date('2099-01-01T00:00:00.000Z')
    const wrongLease = new Date('2099-02-01T00:00:00.000Z')
    await store.claimSync(TEST_ID, TEST_YEAR, lease)

    let error: unknown
    try {
      await store.applySchedule(occurrence, schedule, { lockedUntil: wrongLease })
    } catch (caught) {
      error = caught
    }

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('lease was lost')
    expect(await db.orm.public.Class.where({ occurrenceId: TEST_ID, occurrenceYear: TEST_YEAR }).all()).toHaveLength(0)
    expect((await store.getSyncState(TEST_ID, TEST_YEAR))?.classesSyncedAt).toBeNull()

    await store.applySchedule(occurrence, schedule, { lockedUntil: lease })
    expect(await db.orm.public.Class.where({ occurrenceId: TEST_ID, occurrenceYear: TEST_YEAR }).all()).toHaveLength(1)
  })

  it('stamps classesSyncedAt and classesSyncAttemptedAt when applySchedule writes a non-empty schedule', async () => {
    const before = Date.now() - 5_000
    await store.applySchedule(occurrence, schedule)

    const state = await store.getSyncState(TEST_ID, TEST_YEAR)
    expect(state?.classesSyncedAt).toBeInstanceOf(Date)
    expect(state?.classesSyncAttemptedAt).toBeInstanceOf(Date)
    expect(state?.classesSyncedAt!.getTime()).toBeGreaterThan(before)
    expect(state?.classesSyncAttemptedAt!.getTime()).toBeGreaterThan(before)
    expect(state?.classesSyncLockedUntil).toBeNull()
  })
})
