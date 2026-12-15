import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import type { CatalogOccurrence, OccurrenceSchedule } from '@/domain/ports/catalog-class-sync'
import { occurrenceScheduleHash } from '@/domain/services/occurrence-schedule-hash'
import { createCatalogClassStore } from '@/infrastructure/database/repositories/prisma-catalog-class.store'
import { db } from '@/infrastructure/database/prisma'

// Needs a seeded PostgreSQL database (`bun run db:seed:demo`). Opt-in, like
// the other database tests: `bun run test:db`.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1'
const describeDb = RUN_DB_TESTS ? describe : describe.skip

const USER_ID = '900000020'
const SLOT_ID = 900000001
const ALT_SLOT_ID = 900000002
const PROFESSOR_ID = 900000001
const CLASS_NAME = 'ZZSYNC01'
const OTHER_CLASS_NAME = 'ZZSYNC02'

const occurrence: CatalogOccurrence = { id: 0, year: 0, courseId: 0, semester: 1 }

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
      professors: [{ id: PROFESSOR_ID, acronym: 'ZZT', name: 'Sync Test Professor' }],
    },
  ],
}

const zeroCounts = {
  classes: 0,
  slots: 0,
  updatedSlots: 0,
  professors: 0,
  updatedProfessors: 0,
  slotClasses: 0,
  slotProfessors: 0,
  removedSlots: 0,
  removedSlotClasses: 0,
  removedSlotProfessors: 0,
}

describeDb('catalog class store', () => {
  const store = createCatalogClassStore({ db })
  let existingClassId = 0
  let originalHash = ''

  async function storedHash() {
    const occurrenceRow = await db.orm.public.Occurrence.where({
      id: occurrence.id,
      year: occurrence.year,
    })
      .select('hash')
      .first()
    if (!occurrenceRow) throw new Error(`Occurrence (${occurrence.id}, ${occurrence.year}) was not found`)
    return occurrenceRow.hash
  }

  async function cleanup() {
    await db.orm.public.SlotClass.where((link) => link.slotId.in([SLOT_ID, ALT_SLOT_ID])).deleteAll()
    await db.orm.public.SlotProfessor.where((link) => link.slotId.in([SLOT_ID, ALT_SLOT_ID])).deleteAll()
    await db.orm.public.ScheduleSlot.where((slot) => slot.id.in([SLOT_ID, ALT_SLOT_ID])).deleteAll()
    await db.orm.public.Professor.where({ id: PROFESSOR_ID }).deleteAll()
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()
    await db.orm.public.User.where({ id: USER_ID }).deleteAll()
    if (occurrence.id !== 0) {
      await db.orm.public.Occurrence.where({ id: occurrence.id, year: occurrence.year }).update({
        hash: originalHash,
      })
      await db.orm.public.Class.where({
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        name: CLASS_NAME,
      }).deleteAll()
      await db.orm.public.Class.where({
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        name: OTHER_CLASS_NAME,
      }).deleteAll()
    }
  }

  beforeAll(async () => {
    const classRow = await db.orm.public.Class.select('id', 'occurrenceId', 'occurrenceYear')
      .orderBy((row) => row.id.asc())
      .first()
    if (!classRow) throw new Error('Run `bun run db:seed:demo` before the database tests')

    occurrence.id = classRow.occurrenceId
    occurrence.year = classRow.occurrenceYear
    existingClassId = classRow.id

    originalHash = await storedHash()
  })

  beforeEach(async () => {
    await cleanup()
    await db.orm.public.User.create({ id: USER_ID, name: 'Catalog Sync Test' })
    await db.orm.public.Enrollment.createAll([{ userId: USER_ID, classId: existingClassId }])
  })

  afterAll(cleanup)

  it('writes classes, slots, professors and links', async () => {
    expect(await store.applySchedule(occurrence, schedule)).toEqual({
      classes: 1,
      slots: 1,
      updatedSlots: 0,
      professors: 1,
      updatedProfessors: 0,
      slotClasses: 1,
      slotProfessors: 1,
      removedSlots: 0,
      removedSlotClasses: 0,
      removedSlotProfessors: 0,
    })

    const classes = await db.orm.public.Class.where({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      name: CLASS_NAME,
    }).all()
    const slots = await db.orm.public.ScheduleSlot.where({ id: SLOT_ID }).all()
    const links = await db.orm.public.SlotClass.where({ slotId: SLOT_ID }).all()

    expect(classes).toHaveLength(1)
    expect(classes[0]!.vacancies).toBeNull()
    expect(slots).toHaveLength(1)
    expect(links).toEqual([{ slotId: SLOT_ID, classId: classes[0]!.id }])
  })

  it('stores the schedule hash and leaves it untouched on an unchanged re-run', async () => {
    await store.applySchedule(occurrence, schedule)
    const firstHash = await storedHash()
    expect(firstHash).toBe(occurrenceScheduleHash(schedule))

    expect(await store.applySchedule(occurrence, schedule)).toEqual(zeroCounts)
    expect(await storedHash()).toBe(firstHash)
  })

  it('leaves the stored hash alone when the schedule is empty', async () => {
    await store.applySchedule(occurrence, schedule)
    const before = await storedHash()

    expect(await store.applySchedule(occurrence, { lessons: [] })).toEqual(zeroCounts)
    expect(await storedHash()).toBe(before)
  })

  it('removes a class association the lesson no longer serves', async () => {
    await store.applySchedule(occurrence, {
      lessons: [{ ...schedule.lessons[0]!, classNames: [CLASS_NAME, OTHER_CLASS_NAME] }],
    })
    expect(await db.orm.public.SlotClass.where({ slotId: SLOT_ID }).all()).toHaveLength(2)

    const counts = await store.applySchedule(occurrence, schedule)

    expect(counts.removedSlotClasses).toBe(1)
    expect(await db.orm.public.SlotClass.where({ slotId: SLOT_ID }).all()).toHaveLength(1)
  })

  it('is a no-op on a second run', async () => {
    await store.applySchedule(occurrence, schedule)

    expect(await store.applySchedule(occurrence, schedule)).toEqual(zeroCounts)

    expect(
      await db.orm.public.Class.where({
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        name: CLASS_NAME,
      }).all(),
    ).toHaveLength(1)
    expect(await db.orm.public.ScheduleSlot.where({ id: SLOT_ID }).all()).toHaveLength(1)
  })

  it('updates a slot whose room changed without creating another row', async () => {
    await store.applySchedule(occurrence, schedule)
    const moved: OccurrenceSchedule = {
      lessons: [{ ...schedule.lessons[0]!, location: 'B202' }],
    }

    expect(await store.applySchedule(occurrence, moved)).toEqual({ ...zeroCounts, updatedSlots: 1 })

    const slots = await db.orm.public.ScheduleSlot.where({ id: SLOT_ID }).all()
    expect(slots).toHaveLength(1)
    expect(slots[0]!.location).toBe('B202')

    const newHash = await storedHash()
    expect(newHash).toBe(occurrenceScheduleHash(moved))
    expect(newHash).not.toBe(occurrenceScheduleHash(schedule))
  })

  it('removes links and slots Sigarra no longer reports for a class', async () => {
    await store.applySchedule(occurrence, schedule)

    const rescheduled: OccurrenceSchedule = {
      lessons: [{ ...schedule.lessons[0]!, id: ALT_SLOT_ID, dayOfWeek: 2 }],
    }

    expect(await store.applySchedule(occurrence, rescheduled)).toEqual({
      ...zeroCounts,
      slots: 1,
      slotClasses: 1,
      slotProfessors: 1,
      removedSlots: 1,
      removedSlotClasses: 1,
      removedSlotProfessors: 1,
    })

    expect(await db.orm.public.ScheduleSlot.where({ id: SLOT_ID }).all()).toHaveLength(0)
    expect(await db.orm.public.SlotClass.where({ slotId: SLOT_ID }).all()).toHaveLength(0)
    expect(await db.orm.public.ScheduleSlot.where({ id: ALT_SLOT_ID }).all()).toHaveLength(1)
  })

  it('counts removals from both the fresh-slot and stale-slot cleanup paths in one apply', async () => {
    const initial: OccurrenceSchedule = {
      lessons: [
        { ...schedule.lessons[0]!, classNames: [CLASS_NAME, OTHER_CLASS_NAME] },
        { ...schedule.lessons[0]!, id: ALT_SLOT_ID, classNames: [CLASS_NAME] },
      ],
    }
    await store.applySchedule(occurrence, initial)

    // Strips OTHER_CLASS_NAME from the surviving slot and prunes the stale ALT
    // slot for CLASS_NAME in the same call.
    const counts = await store.applySchedule(occurrence, {
      lessons: [{ ...schedule.lessons[0]!, classNames: [CLASS_NAME] }],
    })

    expect(counts).toEqual({
      ...zeroCounts,
      removedSlots: 1,
      removedSlotClasses: 2,
      removedSlotProfessors: 1,
    })
    expect(await db.orm.public.SlotClass.where({ slotId: SLOT_ID }).all()).toHaveLength(1)
    expect(await db.orm.public.ScheduleSlot.where({ id: ALT_SLOT_ID }).all()).toHaveLength(0)
  })

  it('lists occurrences of the year with their semester and applies the course filter', async () => {
    const listed = await store.listOccurrences({ year: occurrence.year })
    const target = listed.find((row) => row.id === occurrence.id)
    if (!target) throw new Error(`Occurrence ${occurrence.id} was not listed`)

    expect(target.courseId).toBeGreaterThan(0)
    expect([1, 2]).toContain(target.semester)
    expect(listed.every((row) => row.year === occurrence.year)).toBe(true)

    const filtered = await store.listOccurrences({ year: occurrence.year, courseIds: [target.courseId] })
    expect(filtered.length).toBeGreaterThan(0)
    expect(filtered.every((row) => row.courseId === target.courseId)).toBe(true)
    expect(filtered.some((row) => row.id === occurrence.id)).toBe(true)

    expect(await store.listOccurrences({ year: 1900 })).toEqual([])
  })

  it('never touches existing enrollments', async () => {
    await store.applySchedule(occurrence, schedule)

    const enrollments = await db.orm.public.Enrollment.where({ userId: USER_ID }).select('classId').all()

    expect(enrollments).toEqual([{ classId: existingClassId }])
  })
})
