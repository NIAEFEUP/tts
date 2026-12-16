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
const OTHER_PROFESSOR_ID = 900000002
const CLASS_NAME = 'ZZSYNC01'
const OTHER_CLASS_NAME = 'ZZSYNC02'

const occurrence: CatalogOccurrence = { id: 0, year: 0, courseId: 0, semester: 1, faculty: 'feup' }
const otherOccurrence: CatalogOccurrence = { id: 0, year: 0, courseId: 0, semester: 1, faculty: 'feup' }
const occurrenceKey = (target: { id: number; year: number }) => `${target.id}:${target.year}`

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
  const originalHashes = new Map<string, string>()

  async function storedHash(target = occurrence) {
    const occurrenceRow = await db.orm.public.Occurrence.where({
      id: target.id,
      year: target.year,
    })
      .select('hash')
      .first()
    if (!occurrenceRow) throw new Error(`Occurrence (${target.id}, ${target.year}) was not found`)
    return occurrenceRow.hash
  }

  async function cleanup() {
    await db.orm.public.SlotClass.where((link) => link.slotId.in([SLOT_ID, ALT_SLOT_ID])).deleteAll()
    await db.orm.public.SlotProfessor.where((link) => link.slotId.in([SLOT_ID, ALT_SLOT_ID])).deleteAll()
    await db.orm.public.ScheduleSlot.where((slot) => slot.id.in([SLOT_ID, ALT_SLOT_ID])).deleteAll()
    await db.orm.public.Professor.where((professor) => professor.id.in([PROFESSOR_ID, OTHER_PROFESSOR_ID])).deleteAll()
    await db.orm.public.Enrollment.where({ userId: USER_ID }).deleteAll()
    await db.orm.public.User.where({ id: USER_ID }).deleteAll()
    for (const target of [occurrence, otherOccurrence]) {
      if (target.id === 0) continue
      await db.orm.public.Occurrence.where({ id: target.id, year: target.year }).update({
        hash: originalHashes.get(occurrenceKey(target)) ?? '',
      })
      for (const name of [CLASS_NAME, OTHER_CLASS_NAME]) {
        await db.orm.public.Class.where({
          occurrenceId: target.id,
          occurrenceYear: target.year,
          name,
        }).deleteAll()
      }
    }
  }

  beforeAll(async () => {
    const classRow = await db.orm.public.Class.select('id')
      .orderBy((row) => row.id.asc())
      .first()
    if (!classRow) throw new Error('Run `bun run db:seed:demo` before the database tests')
    existingClassId = classRow.id

    const usedOccurrences = new Set(
      (await db.orm.public.Class.select('occurrenceId', 'occurrenceYear').all()).map((row) =>
        occurrenceKey({ id: row.occurrenceId, year: row.occurrenceYear }),
      ),
    )
    const occurrences = (
      await db.orm.public.Occurrence.select('id', 'year', 'courseId')
        .orderBy((row) => row.id.asc())
        .all()
    ).filter((row) => !usedOccurrences.has(occurrenceKey({ id: row.id, year: row.year })))
    const [first, second] = occurrences
    if (!first || !second) throw new Error('Seed demo data with at least two occurrences without classes')

    occurrence.id = first.id
    occurrence.year = first.year
    occurrence.courseId = first.courseId
    otherOccurrence.id = second.id
    otherOccurrence.year = second.year
    otherOccurrence.courseId = second.courseId

    for (const target of [occurrence, otherOccurrence]) {
      originalHashes.set(occurrenceKey(target), await storedHash(target))
    }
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

  it('removes a professor link the lesson no longer serves and changes the hash', async () => {
    const otherProfessor = { id: OTHER_PROFESSOR_ID, acronym: 'ZZO', name: 'Other Test Professor' }
    const twoProfessors: OccurrenceSchedule = {
      lessons: [
        {
          ...schedule.lessons[0]!,
          professors: [...schedule.lessons[0]!.professors, otherProfessor],
        },
      ],
    }
    await store.applySchedule(occurrence, twoProfessors)
    const originalHash = await storedHash()

    expect(await store.applySchedule(occurrence, schedule)).toEqual({
      ...zeroCounts,
      removedSlotProfessors: 1,
    })

    expect(await db.orm.public.SlotProfessor.where({ slotId: SLOT_ID }).all()).toEqual([
      { slotId: SLOT_ID, professorId: PROFESSOR_ID },
    ])
    expect(await storedHash()).toBe(occurrenceScheduleHash(schedule))
    expect(await storedHash()).not.toBe(originalHash)
  })

  it('includes retained unsampled classes in the stored hash', async () => {
    const initial: OccurrenceSchedule = {
      lessons: [schedule.lessons[0]!, { ...schedule.lessons[0]!, id: ALT_SLOT_ID, classNames: [OTHER_CLASS_NAME] }],
    }
    await store.applySchedule(occurrence, initial)

    expect(await store.applySchedule(occurrence, schedule)).toEqual(zeroCounts)
    expect(await storedHash()).toBe(occurrenceScheduleHash(initial))
  })

  it('recomputes other occurrences when a shared professor acronym is filled', async () => {
    const nullAcronymSchedule: OccurrenceSchedule = {
      lessons: [
        {
          ...schedule.lessons[0]!,
          professors: [{ id: PROFESSOR_ID, acronym: null, name: 'Sync Test Professor' }],
        },
      ],
    }
    await store.applySchedule(occurrence, nullAcronymSchedule)
    const original = await storedHash(occurrence)

    const otherSchedule: OccurrenceSchedule = {
      lessons: [
        {
          ...schedule.lessons[0]!,
          id: ALT_SLOT_ID,
          classNames: [OTHER_CLASS_NAME],
          professors: [{ id: PROFESSOR_ID, acronym: 'ZZT', name: 'Sync Test Professor' }],
        },
      ],
    }
    await store.applySchedule(otherOccurrence, otherSchedule)

    const expected = occurrenceScheduleHash({
      lessons: [
        {
          ...nullAcronymSchedule.lessons[0]!,
          professors: [{ id: PROFESSOR_ID, acronym: 'ZZT', name: 'Sync Test Professor' }],
        },
      ],
    })
    expect(await storedHash(occurrence)).toBe(expected)
    expect(await storedHash(occurrence)).not.toBe(original)
    expect(await storedHash(otherOccurrence)).toBe(occurrenceScheduleHash(otherSchedule))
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

  it("recomputes the other occurrence's hash when a shared slot changes", async () => {
    const otherSchedule: OccurrenceSchedule = {
      lessons: [{ ...schedule.lessons[0]!, classNames: [OTHER_CLASS_NAME] }],
    }
    await store.applySchedule(occurrence, schedule)
    await store.applySchedule(otherOccurrence, otherSchedule)
    const originalOtherHash = await storedHash(otherOccurrence)

    const moved: OccurrenceSchedule = {
      lessons: [{ ...schedule.lessons[0]!, location: 'B202' }],
    }
    expect(await store.applySchedule(occurrence, moved)).toEqual({ ...zeroCounts, updatedSlots: 1 })

    expect(await storedHash(occurrence)).toBe(occurrenceScheduleHash(moved))
    expect(await storedHash(otherOccurrence)).toBe(
      occurrenceScheduleHash({
        lessons: [{ ...otherSchedule.lessons[0]!, location: 'B202' }],
      }),
    )
    expect(await storedHash(otherOccurrence)).not.toBe(originalOtherHash)
  })

  it('computes shared occurrence hashes after a concurrent refresh commits its private slot', async () => {
    const otherSchedule: OccurrenceSchedule = {
      lessons: [
        { ...schedule.lessons[0]!, classNames: [OTHER_CLASS_NAME] },
        {
          ...schedule.lessons[0]!,
          id: ALT_SLOT_ID,
          location: 'C101',
          classNames: [OTHER_CLASS_NAME],
        },
      ],
    }
    await store.applySchedule(occurrence, schedule)
    await store.applySchedule(otherOccurrence, otherSchedule)

    let markOtherLocked!: () => void
    let releaseOther!: () => void
    const otherLocked = new Promise<void>((resolve) => {
      markOtherLocked = resolve
    })
    const waitForRelease = new Promise<void>((resolve) => {
      releaseOther = resolve
    })
    const otherRefresh = db.transaction(async (tx) => {
      await tx.orm.public.ScheduleSlot.where({ id: ALT_SLOT_ID }).update({ location: 'C202' })
      const stored = await tx.orm.public.Occurrence.where({
        id: otherOccurrence.id,
        year: otherOccurrence.year,
      })
        .select('hash')
        .first()
      if (!stored) throw new Error('Expected the other occurrence to exist')
      await tx.orm.public.Occurrence.where({
        id: otherOccurrence.id,
        year: otherOccurrence.year,
      }).update({ hash: stored.hash })
      markOtherLocked()
      await waitForRelease
    })

    await otherLocked
    const moved: OccurrenceSchedule = {
      lessons: [{ ...schedule.lessons[0]!, location: 'B202' }],
    }
    const applyOccurrence = store.applySchedule(occurrence, moved)
    await new Promise((resolve) => setTimeout(resolve, 100))
    releaseOther()
    await Promise.all([otherRefresh, applyOccurrence])

    expect(await storedHash(otherOccurrence)).toBe(
      occurrenceScheduleHash({
        lessons: [
          { ...otherSchedule.lessons[0]!, location: 'B202' },
          { ...otherSchedule.lessons[1]!, location: 'C202' },
        ],
      }),
    )
    expect(await storedHash(occurrence)).toBe(occurrenceScheduleHash(moved))
  })

  it('keeps another occurrence class link on a shared slot when one occurrence syncs', async () => {
    await store.applySchedule(occurrence, schedule)
    await store.applySchedule(otherOccurrence, {
      lessons: [{ ...schedule.lessons[0]!, classNames: [OTHER_CLASS_NAME] }],
    })

    const firstClass = await db.orm.public.Class.where({
      occurrenceId: occurrence.id,
      occurrenceYear: occurrence.year,
      name: CLASS_NAME,
    }).first()
    const secondClass = await db.orm.public.Class.where({
      occurrenceId: otherOccurrence.id,
      occurrenceYear: otherOccurrence.year,
      name: OTHER_CLASS_NAME,
    }).first()
    if (!firstClass || !secondClass) throw new Error('Expected both occurrence classes to exist')

    const links = await db.orm.public.SlotClass.where({ slotId: SLOT_ID }).all()
    expect(links.map((link) => link.classId).sort((a, b) => a - b)).toEqual(
      [firstClass.id, secondClass.id].sort((a, b) => a - b),
    )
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
