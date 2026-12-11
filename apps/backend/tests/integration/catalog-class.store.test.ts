import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import type { CatalogOccurrence, OccurrenceSchedule } from '@/domain/ports/catalog-class-sync'
import { createCatalogClassStore } from '@/infrastructure/database/repositories/prisma-catalog-class.store'
import { db } from '@/infrastructure/database/prisma'

// Needs a seeded PostgreSQL database (`bun run db:seed:demo`). Opt-in, like
// the other database tests: `bun run test:db`.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1'
const describeDb = RUN_DB_TESTS ? describe : describe.skip

const USER_ID = '900000020'
const SLOT_ID = 900000001
const PROFESSOR_ID = 900000001
const CLASS_NAME = 'ZZSYNC01'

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
}

describeDb('catalog class store', () => {
  const store = createCatalogClassStore({ db })
  let existingClassId = 0

  async function cleanup() {
    await db.orm.public.SlotClass.where({ slotId: SLOT_ID }).deleteAll()
    await db.orm.public.SlotProfessor.where({ slotId: SLOT_ID }).deleteAll()
    await db.orm.public.ScheduleSlot.where({ id: SLOT_ID }).deleteAll()
    await db.orm.public.Professor.where({ id: PROFESSOR_ID }).deleteAll()
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()
    await db.orm.public.User.where({ id: USER_ID }).deleteAll()
    if (occurrence.id !== 0) {
      await db.orm.public.Class.where({
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        name: CLASS_NAME,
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
  })

  it('never touches existing enrollments', async () => {
    await store.applySchedule(occurrence, schedule)

    const enrollments = await db.orm.public.Enrollment.where({ userId: USER_ID }).select('classId').all()

    expect(enrollments).toEqual([{ classId: existingClassId }])
  })
})
