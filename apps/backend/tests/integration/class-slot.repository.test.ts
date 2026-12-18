import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'

import { and } from '@prisma/orm-postgres/orm-client'

import { db } from '@/infrastructure/database/prisma'
import { createClassRepository } from '@/infrastructure/database/repositories/prisma-class.repository'
import { createFacultyRepository } from '@/infrastructure/database/repositories/prisma-faculty.repository'
import { createSlotRepository } from '@/infrastructure/database/repositories/prisma-slot.repository'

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

// Exercises the real Prisma implementations of the faculty catalog and the
// class/slot/roster reads. The suite needs a seeded database; run with
// `bun run test:db`.
const ROSTER_USERS = [
  { id: '900600001', name: 'Ana' },
  { id: '900600002', name: 'Ana' },
  { id: '900600003', name: 'Bruno' },
  { id: '900600004', name: 'Zoe' },
  { id: '900600005', name: 'Ana' },
]
const USER_IDS = ROSTER_USERS.map((user) => user.id)
const PROFESSOR_IDS = [990001, 990002]
const TEST_CLASS_NAMES = ['TEST-AAA', 'TEST-BBB', 'TEST-SHARED']

type FacultyRow = { acronym: string; name: string | null }
type SeededClass = { id: number; occurrenceId: number; occurrenceYear: number; name: string; vacancies: number | null }

describeDb('faculty, class and slot repositories against the database', () => {
  const faculties = createFacultyRepository({ db })
  const classes = createClassRepository({ db })
  const slots = createSlotRepository({ db })

  let faculty: FacultyRow
  let facultyCourseId: number
  let facultyCourseYear: number
  let occurrence: OccurrenceDetails
  let seededClasses: ClassRow[]
  let seededClass: SeededClass
  let seededSlot: { id: number }
  let classA: { id: number }
  let classB: { id: number }
  let sharedClass: { id: number }

  const occurrenceKey = (row: OccurrenceKey) => `${row.id}:${row.year}`

  const required = <T>(candidate: T | null | undefined, message: string): T => {
    if (candidate === null || candidate === undefined) throw new Error(message)
    return candidate
  }

  beforeAll(async () => {
    const facultyRows = (await db.orm.public.Faculty.select('acronym', 'name')
      .orderBy((row) => row.acronym.asc())
      .all()) as FacultyRow[]
    const facultyLinks = await db.orm.public.FacultyCourse.select('facultyId', 'courseId').all()
    const courseIdsByFaculty = new Map<string, number[]>()
    for (const link of facultyLinks) {
      const assigned = courseIdsByFaculty.get(link.facultyId)
      if (assigned) assigned.push(link.courseId)
      else courseIdsByFaculty.set(link.facultyId, [link.courseId])
    }

    faculty = required(
      facultyRows.find((row) => (courseIdsByFaculty.get(row.acronym)?.length ?? 0) >= 1),
      'Seed a demo faculty that offers a course',
    )
    facultyCourseId = required(courseIdsByFaculty.get(faculty.acronym), 'The faculty has no courses')[0]!
    const facultyCourse = required(
      await db.orm.public.Course.where({ id: facultyCourseId }).first(),
      'The faculty course row is missing',
    )
    facultyCourseYear = facultyCourse.year

    const occurrenceRows = await listOccurrenceDetails()
    const allClasses = await listClasses()
    const classesByOccurrence = new Map<string, ClassRow[]>()
    for (const classRow of allClasses) {
      const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
      const assigned = classesByOccurrence.get(key)
      if (assigned) assigned.push(classRow)
      else classesByOccurrence.set(key, [classRow])
    }
    const classesOf = (row: OccurrenceKey) => classesByOccurrence.get(occurrenceKey(row)) ?? []

    // Roster tests must not see the demo enrollments, so use an occurrence
    // whose classes have no Enrollment rows at all.
    const enrolledClassIds = new Set((await db.orm.public.Enrollment.select('classId').all()).map((row) => row.classId))
    const cleanOccurrence = required(
      occurrenceRows.find(
        (row) => classesOf(row).length >= 1 && classesOf(row).every((classRow) => !enrolledClassIds.has(classRow.id)),
      ),
      'Seed a demo occurrence with classes and no enrollments',
    )
    occurrence = cleanOccurrence
    seededClasses = classesOf(occurrence)

    const slotLinks = await db.orm.public.SlotClass.where((link) =>
      link.classId.in(seededClasses.map((classRow) => classRow.id)),
    )
      .orderBy((link) => link.slotId.asc())
      .all()
    const firstLink = required(slotLinks[0], 'Seed a demo class with a schedule slot')
    seededClass = required(
      await db.orm.public.Class.where({ id: firstLink.classId }).first(),
      'The class row is missing',
    )
    seededSlot = required(
      await db.orm.public.ScheduleSlot.where({ id: firstLink.slotId }).select('id').first(),
      'The slot row is missing',
    )
  })

  beforeEach(async () => {
    await db.orm.public.SlotProfessor.where((link) => link.professorId.in(PROFESSOR_IDS)).deleteAll()
    await db.orm.public.Professor.where((professor) => professor.id.in(PROFESSOR_IDS)).deleteAll()

    await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in(USER_IDS)).deleteAll()
    await db.orm.public.Class.where((classRow) =>
      and(
        classRow.occurrenceId.eq(occurrence.id),
        classRow.occurrenceYear.eq(occurrence.year),
        classRow.name.in(TEST_CLASS_NAMES),
      ),
    ).deleteAll()
    await db.orm.public.User.where((user) => user.id.in(USER_IDS)).deleteAll()

    await createTestUsers(ROSTER_USERS)
    await db.orm.public.Professor.createAll([
      { id: PROFESSOR_IDS[0]!, acronym: 'AS', name: 'Ana Silva' },
      { id: PROFESSOR_IDS[1]!, acronym: null, name: null },
    ])

    const classesById = new Map<number, { id: number }>()
    for (const [name, target] of [
      ['TEST-AAA', 'a'],
      ['TEST-BBB', 'b'],
      ['TEST-SHARED', 'shared'],
    ] as const) {
      const created = await db.orm.public.Class.create({
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        name,
        vacancies: 10,
      })
      classesById.set(target === 'a' ? 1 : target === 'b' ? 2 : 3, created)
    }
    classA = required(classesById.get(1), 'class A was not created')
    classB = required(classesById.get(2), 'class B was not created')
    sharedClass = required(classesById.get(3), 'the shared class was not created')

    // The seeded slot is shared with one extra class and carries two professors,
    // so the shared-slot and professor joins have something to resolve.
    await db.orm.public.SlotClass.create({ slotId: seededSlot.id, classId: sharedClass.id })
    await db.orm.public.SlotProfessor.createAll(
      PROFESSOR_IDS.map((professorId) => ({ slotId: seededSlot.id, professorId })),
    )
  })

  afterAll(async () => {
    await db.orm.public.SlotProfessor.where((link) => link.professorId.in(PROFESSOR_IDS)).deleteAll()
    await db.orm.public.Professor.where((professor) => professor.id.in(PROFESSOR_IDS)).deleteAll()
    await db.orm.public.Enrollment.where((enrollment) => enrollment.userId.in(USER_IDS)).deleteAll()
    await db.orm.public.Class.where((classRow) =>
      and(
        classRow.occurrenceId.eq(occurrence.id),
        classRow.occurrenceYear.eq(occurrence.year),
        classRow.name.in(TEST_CLASS_NAMES),
      ),
    ).deleteAll()
    await deleteTestUsers(USER_IDS)
  })

  it('lists every faculty ordered by acronym and reads one by acronym', async () => {
    const expected = await db.orm.public.Faculty.select('acronym', 'name')
      .orderBy((row) => row.acronym.asc())
      .all()

    expect(await faculties.findAll()).toEqual(expected)
    expect(await faculties.findByAcronym(faculty.acronym)).toEqual(faculty)
    expect(await faculties.findByAcronym('NOPE')).toBeNull()
  })

  it('lists the courses of a faculty, optionally filtered by year', async () => {
    const offered = await faculties.findCoursesByFaculty(faculty.acronym)
    const current = await faculties.findCoursesByFaculty(faculty.acronym, facultyCourseYear)
    const links = await db.orm.public.FacultyCourse.where({ facultyId: faculty.acronym }).select('courseId').all()
    const expected = await db.orm.public.Course.where((row) => row.id.in(links.map((link) => link.courseId)))
      .select('acronym')
      .orderBy((row) => row.acronym.asc())
      .all()

    expect(offered.length).toBeGreaterThan(0)
    expect(offered.every((course) => course.faculties.includes(faculty.acronym))).toBe(true)
    expect(offered.some((course) => course.id === facultyCourseId)).toBe(true)
    expect(offered.map((course) => course.acronym)).toEqual(expected.map((course) => course.acronym))

    expect(current.length).toBeGreaterThan(0)
    expect(current.every((course) => course.year === facultyCourseYear)).toBe(true)
    expect(await faculties.findCoursesByFaculty('NOPE')).toEqual([])
  })

  it('returns a class with its slots and the professors on them', async () => {
    const detail = await classes.findById(seededClass.id)
    const links = await db.orm.public.SlotClass.where({ classId: seededClass.id }).select('slotId').all()

    expect(detail).toMatchObject({
      id: seededClass.id,
      occurrenceId: seededClass.occurrenceId,
      occurrenceYear: seededClass.occurrenceYear,
      name: seededClass.name,
      vacancies: seededClass.vacancies,
    })
    expect(detail?.slots.map((slot) => slot.id)).toEqual(links.map((link) => link.slotId).sort((a, b) => a - b))
    expect(detail?.filteredTeachers).toEqual(detail?.slots.flatMap((slot) => slot.professors.map((p) => p.id)))
    expect(detail?.filteredTeachers).toEqual(expect.arrayContaining(PROFESSOR_IDS))
    expect(await classes.findById(2147483647)).toBeNull()
  })

  it('lists every class of an occurrence ordered by id', async () => {
    const result = await classes.findByOccurrence(occurrence.id, occurrence.year)
    const ids = result.map((classRow) => classRow.id)

    expect(ids).toEqual(ids.slice().sort((a, b) => a - b))
    expect(ids).toEqual(expect.arrayContaining([seededClass.id, classA.id, classB.id, sharedClass.id]))
    expect(
      result.every(
        (classRow) => classRow.occurrenceId === occurrence.id && classRow.occurrenceYear === occurrence.year,
      ),
    ).toBe(true)
    expect(await classes.findByOccurrence(occurrence.id, 1900)).toEqual([])
  })

  it('lists a slot with every class that shares it and its professors', async () => {
    const detail = await slots.findById(seededSlot.id)
    const professors = await slots.findProfessors(seededSlot.id)

    expect(detail).toBeDefined()
    expect(detail?.classes.map((classRow) => classRow.id)).toEqual(
      expect.arrayContaining([seededClass.id, sharedClass.id]),
    )
    expect(detail?.classes.map((classRow) => classRow.id)).toEqual(
      detail!.classes
        .map((classRow) => classRow.id)
        .slice()
        .sort((a, b) => a - b),
    )
    expect(professors?.map((professor) => professor.id)).toEqual([...PROFESSOR_IDS].sort((a, b) => a - b))
    expect(detail?.professors.map((professor) => professor.id)).toEqual(professors?.map((professor) => professor.id))
    expect(await slots.findById(2147483647)).toBeNull()
    expect(await slots.findProfessors(2147483647)).toBeNull()
  })

  it('lists the occurrence slots ordered by id and keeps each class in its occurrence', async () => {
    const result = await slots.findByOccurrence(occurrence.id, occurrence.year)
    const ids = result.map((slot) => slot.id)
    const occurrenceClassIds = new Set([
      ...seededClasses.map((classRow) => classRow.id),
      classA.id,
      classB.id,
      sharedClass.id,
    ])

    expect(ids).toEqual(ids.slice().sort((a, b) => a - b))
    expect(ids).toContain(seededSlot.id)
    for (const slot of result) {
      expect(slot.classes.every((classRow) => occurrenceClassIds.has(classRow.id))).toBe(true)
    }
    expect(await slots.findByOccurrence(occurrence.id, 1900)).toEqual([])

    const withoutProfessors = required(
      result.find((slot) => slot.id !== seededSlot.id),
      'Seed a second slot without professors',
    )
    expect(withoutProfessors.professors).toEqual([])
    expect(await slots.findProfessors(withoutProfessors.id)).toEqual([])
  })

  it('returns an empty roster for an occurrence with no enrollments', async () => {
    expect(await classes.findStudentsByOccurrence(occurrence.id, occurrence.year)).toEqual([])
  })

  it('lists a class students ordered by NMEC, or null for an unknown class', async () => {
    await enroll(ROSTER_USERS[0]!.id, classA.id)
    await enroll(ROSTER_USERS[0]!.id, classB.id)
    await enroll(ROSTER_USERS[1]!.id, classB.id)
    await enroll(ROSTER_USERS[2]!.id, classA.id)
    await enroll(ROSTER_USERS[3]!.id, classA.id)
    await enroll(ROSTER_USERS[4]!.id, classA.id)

    expect(await classes.findStudentsByClassId(classA.id)).toEqual([
      { id: ROSTER_USERS[0]!.id, name: 'Ana' },
      { id: ROSTER_USERS[2]!.id, name: 'Bruno' },
      { id: ROSTER_USERS[3]!.id, name: 'Zoe' },
      { id: ROSTER_USERS[4]!.id, name: 'Ana' },
    ])
    expect(await classes.findStudentsByClassId(2147483647)).toBeNull()
  })

  it('orders the occurrence roster by class, name and NMEC, deduping each student', async () => {
    await enroll(ROSTER_USERS[0]!.id, classA.id)
    await enroll(ROSTER_USERS[0]!.id, classB.id)
    await enroll(ROSTER_USERS[1]!.id, classB.id)
    await enroll(ROSTER_USERS[2]!.id, classA.id)
    await enroll(ROSTER_USERS[3]!.id, classA.id)
    await enroll(ROSTER_USERS[4]!.id, classA.id)

    expect(await classes.findStudentsByOccurrence(occurrence.id, occurrence.year)).toEqual([
      { id: ROSTER_USERS[0]!.id, name: 'Ana', classId: classA.id, className: 'TEST-AAA' },
      { id: ROSTER_USERS[4]!.id, name: 'Ana', classId: classA.id, className: 'TEST-AAA' },
      { id: ROSTER_USERS[2]!.id, name: 'Bruno', classId: classA.id, className: 'TEST-AAA' },
      { id: ROSTER_USERS[3]!.id, name: 'Zoe', classId: classA.id, className: 'TEST-AAA' },
      { id: ROSTER_USERS[1]!.id, name: 'Ana', classId: classB.id, className: 'TEST-BBB' },
    ])
  })

  it('excludes the caller from the occurrence roster', async () => {
    await enroll(ROSTER_USERS[0]!.id, classA.id)
    await enroll(ROSTER_USERS[0]!.id, classB.id)
    await enroll(ROSTER_USERS[1]!.id, classB.id)

    const roster = await classes.findStudentsByOccurrence(occurrence.id, occurrence.year, {
      excludeUserId: ROSTER_USERS[0]!.id,
    })

    expect(roster.map((student) => student.id)).toEqual([ROSTER_USERS[1]!.id])
  })

  async function enroll(userId: string, classId: number): Promise<void> {
    await db.orm.public.Enrollment.create({ userId, classId })
  }
})
