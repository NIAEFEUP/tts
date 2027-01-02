import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'
import { createEnrollmentRepository } from '@/infrastructure/database/repositories/prisma-enrollment.repository'
import { db } from '@/infrastructure/database/prisma'
import { describeDb } from './support/db-test-utils'

const USER_ID = '900000010'

type ClassRow = { id: number; occurrenceId: number; occurrenceYear: number; name: string }

const scheduleEnrollment = (row: ClassRow): ScheduleEnrollment => ({
  occurrenceId: row.occurrenceId,
  occurrenceYear: row.occurrenceYear,
  className: row.name,
})

describeDb('enrollment repository schedule sync', () => {
  const enrollments = createEnrollmentRepository({ db })
  let firstClass: ClassRow
  let secondClass: ClassRow

  const enrollmentRows = () => db.orm.public.Enrollment.where({ userId: USER_ID }).select('classId').all()
  const marker = async () =>
    (await db.orm.public.User.where({ id: USER_ID }).select('enrollmentsSyncedAt').first())?.enrollmentsSyncedAt ?? null

  beforeAll(async () => {
    const classes = await db.orm.public.Class.select('id', 'occurrenceId', 'occurrenceYear', 'name').all()
    const byOccurrence = new Map<string, ClassRow[]>()
    for (const classRow of classes) {
      const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
      const list = byOccurrence.get(key) ?? []
      list.push(classRow)
      byOccurrence.set(key, list)
    }

    const pair = [...byOccurrence.values()].find((list) => list.length >= 2)
    if (!pair?.[0] || !pair[1]) throw new Error('Run `bun run db:seed:demo` before the database tests')

    firstClass = pair[0]
    secondClass = pair[1]
  })

  beforeEach(async () => {
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()
    await db.orm.public.User.where({ id: USER_ID }).deleteAll()
    await db.orm.public.User.create({ id: USER_ID, name: 'Schedule Refresh Test' })
    await db.orm.public.Enrollment.createAll([{ userId: USER_ID, classId: secondClass.id }])
  })

  afterAll(async () => {
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()
    await db.orm.public.User.where({ id: USER_ID }).deleteAll()
  })

  it('replaces the rows and reports how many were written', async () => {
    const result = await enrollments.replaceForUser(USER_ID, [scheduleEnrollment(firstClass)])

    expect(result).toEqual({ kind: 'replaced', written: 1 })
    expect(await enrollmentRows()).toEqual([{ classId: firstClass.id }])
  })

  it('can replace the same multi-row set twice without a duplicate-key error', async () => {
    const both = [scheduleEnrollment(firstClass), scheduleEnrollment(secondClass)]
    await db.orm.public.Enrollment.createAll([{ userId: USER_ID, classId: firstClass.id }])

    expect(await enrollments.replaceForUser(USER_ID, both)).toEqual({ kind: 'replaced', written: 2 })
    expect(await enrollments.replaceForUser(USER_ID, both)).toEqual({ kind: 'replaced', written: 2 })

    const rows = await enrollmentRows()
    expect(rows.map((row) => row.classId).sort((a, b) => a - b)).toEqual(
      [firstClass.id, secondClass.id].sort((a, b) => a - b),
    )
  })

  it('leaves the current rows untouched when a class is missing from the catalog', async () => {
    const missing = { ...scheduleEnrollment(firstClass), className: 'CLASS-NOT-IN-CATALOG' }

    const result = await enrollments.replaceForUser(USER_ID, [missing])

    expect(result).toEqual({ kind: 'missing-classes', missing: [missing] })
    expect(await enrollmentRows()).toEqual([{ classId: secondClass.id }])
  })

  it('clears the rows when the authoritative list is empty and marks the student initialized', async () => {
    const result = await enrollments.replaceForUser(USER_ID, [])

    expect(result).toEqual({ kind: 'replaced', written: 0 })
    expect(await enrollmentRows()).toEqual([])
    expect(await marker()).not.toBeNull()
  })

  it('serializes concurrent replacements instead of merging both class sets', async () => {
    await Promise.all([
      enrollments.replaceForUser(USER_ID, [scheduleEnrollment(firstClass)]),
      enrollments.replaceForUser(USER_ID, [scheduleEnrollment(secondClass)]),
    ])

    const rows = await enrollmentRows()
    expect(rows).toHaveLength(1)
    expect([firstClass.id, secondClass.id]).toContain(rows[0]!.classId)
  })

  it('fills the rows when the student has none yet and marks the student initialized', async () => {
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()

    const result = await enrollments.fillForUserIfEmpty(USER_ID, [scheduleEnrollment(firstClass)])

    expect(result).toEqual({ kind: 'filled', written: 1 })
    expect(await enrollmentRows()).toEqual([{ classId: firstClass.id }])
    expect(await marker()).not.toBeNull()
  })

  it('leaves existing rows untouched instead of replacing them', async () => {
    const result = await enrollments.fillForUserIfEmpty(USER_ID, [scheduleEnrollment(firstClass)])

    expect(result).toEqual({ kind: 'skipped' })
    expect(await enrollmentRows()).toEqual([{ classId: secondClass.id }])
  })

  it('skips a synced student whose schedule is legitimately empty', async () => {
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()
    // An accepted drop/refresh to empty stamps the marker while leaving no rows.
    await db.orm.public.User.where({ id: USER_ID }).update({ enrollmentsSyncedAt: Temporal.Now.instant() })

    expect(await enrollments.getSyncState(USER_ID)).toEqual({ initialized: true, syncedAt: expect.any(Number) })
    expect(await enrollments.fillForUserIfEmpty(USER_ID, [scheduleEnrollment(firstClass)])).toEqual({
      kind: 'skipped',
    })
    expect(await enrollmentRows()).toEqual([])
  })

  it('reports an uninitialized student as unsynced', async () => {
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()

    expect(await enrollments.getSyncState(USER_ID)).toEqual({ initialized: false, syncedAt: null })
  })

  it('leaves the rows untouched when a class is missing from the catalog', async () => {
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()
    const missing = { ...scheduleEnrollment(firstClass), className: 'CLASS-NOT-IN-CATALOG' }

    const result = await enrollments.fillForUserIfEmpty(USER_ID, [missing])

    expect(result).toEqual({ kind: 'missing-classes', missing: [missing] })
    expect(await enrollmentRows()).toEqual([])
  })

  it('reports rows without a marker as initialized with an unknown age', async () => {
    expect(await enrollments.getSyncState(USER_ID)).toEqual({ initialized: true, syncedAt: null })
  })

  it('reports no state for an unknown user', async () => {
    expect(await enrollments.getSyncState('900000099')).toBeNull()
  })

  it('refreshes the rows and moves the marker when nothing changed since it was read', async () => {
    const syncedAt = Temporal.Instant.from('2026-02-01T00:00:00.123456Z')
    await db.orm.public.User.where({ id: USER_ID }).update({ enrollmentsSyncedAt: syncedAt })
    const state = await enrollments.getSyncState(USER_ID)

    const result = await enrollments.refreshForUser(USER_ID, [scheduleEnrollment(firstClass)], state!.syncedAt)

    expect(result).toEqual({ kind: 'replaced', written: 1 })
    expect(await enrollmentRows()).toEqual([{ classId: firstClass.id }])
    expect((await marker())!.epochMilliseconds).toBeGreaterThan(syncedAt.epochMilliseconds)
  })

  it('leaves rows and marker untouched when touchMarker is false and the class set is unchanged', async () => {
    const syncedAt = Temporal.Instant.from('2026-02-01T00:00:00.123456Z')
    await db.orm.public.User.where({ id: USER_ID }).update({ enrollmentsSyncedAt: syncedAt })
    const state = await enrollments.getSyncState(USER_ID)

    const result = await enrollments.refreshForUser(USER_ID, [scheduleEnrollment(secondClass)], state!.syncedAt, {
      touchMarker: false,
    })

    expect(result).toEqual({ kind: 'replaced', written: 1 })
    expect(await enrollmentRows()).toEqual([{ classId: secondClass.id }])
    expect((await marker())!.epochMilliseconds).toBe(syncedAt.epochMilliseconds)
  })

  it('still rewrites rows and moves the marker with touchMarker false when the class set changes', async () => {
    const syncedAt = Temporal.Instant.from('2026-02-01T00:00:00.123456Z')
    await db.orm.public.User.where({ id: USER_ID }).update({ enrollmentsSyncedAt: syncedAt })
    const state = await enrollments.getSyncState(USER_ID)

    const result = await enrollments.refreshForUser(USER_ID, [scheduleEnrollment(firstClass)], state!.syncedAt, {
      touchMarker: false,
    })

    expect(result).toEqual({ kind: 'replaced', written: 1 })
    expect(await enrollmentRows()).toEqual([{ classId: firstClass.id }])
    expect((await marker())!.epochMilliseconds).toBeGreaterThan(syncedAt.epochMilliseconds)
  })

  it('does not overwrite a manual refresh that landed after the state was read', async () => {
    const state = await enrollments.getSyncState(USER_ID)
    await enrollments.replaceForUser(USER_ID, [scheduleEnrollment(firstClass)])

    const result = await enrollments.refreshForUser(USER_ID, [scheduleEnrollment(secondClass)], state!.syncedAt)

    expect(result).toEqual({ kind: 'skipped' })
    expect(await enrollmentRows()).toEqual([{ classId: firstClass.id }])
  })

  it('keeps the rows and the marker when a refreshed class is missing from the catalog', async () => {
    const missing = { ...scheduleEnrollment(firstClass), className: 'CLASS-NOT-IN-CATALOG' }

    expect(await enrollments.refreshForUser(USER_ID, [missing], null)).toEqual({
      kind: 'missing-classes',
      missing: [missing],
    })
    expect(await enrollmentRows()).toEqual([{ classId: secondClass.id }])
    expect(await marker()).toBeNull()
  })
})
