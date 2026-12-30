import { afterAll, beforeEach, expect, it } from 'bun:test'

import { db } from '@/infrastructure/database/prisma'
import { createAdminRepository } from '@/infrastructure/database/repositories/prisma-admin.repository'

import { createTestUsers, deleteTestUsers, describeDb, listOccurrenceDetails } from './support/db-test-utils'

const ADMIN_ID = '900400001'
const PAST_COURSE_ID = 900400
const PAST_OCCURRENCE_ID = 900400

describeDb('admin repository (database)', () => {
  const admins = createAdminRepository({ db })

  async function removeTestData() {
    await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.AdminCourse.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.Occurrence.where({ id: PAST_OCCURRENCE_ID }).deleteAll()
    await db.orm.public.Course.where({ id: PAST_COURSE_ID }).deleteAll()
    await deleteTestUsers([ADMIN_ID])
  }

  beforeEach(removeTestData)
  afterAll(removeTestData)

  it('regression #1098: labels occurrences of any academic year with their own course acronym', async () => {
    const [current] = await listOccurrenceDetails()
    if (!current) throw new Error('Run `bun run db:seed:demo` before the database tests')
    const currentCourse = await db.orm.public.Course.where({ id: current.courseId }).select('acronym').first()
    const pastYear = current.year - 1

    await createTestUsers([{ id: ADMIN_ID, name: 'DB Scope Admin', email: 'db-scope-admin@up.pt' }])
    await db.orm.public.Course.create({
      id: PAST_COURSE_ID,
      acronym: 'PAST',
      name: 'Past Course',
      courseType: 'L',
      year: pastYear,
      url: 'https://example.test/course',
    })
    await db.orm.public.Occurrence.create({
      id: PAST_OCCURRENCE_ID,
      year: pastYear,
      courseId: PAST_COURSE_ID,
      courseUnitId: current.courseUnitId,
      semester: 1,
      ects: 6,
      url: 'https://example.test/occurrence',
    })
    await db.orm.public.AdminOccurrence.createAll([
      { userId: ADMIN_ID, occurrenceId: PAST_OCCURRENCE_ID, occurrenceYear: pastYear },
      { userId: ADMIN_ID, occurrenceId: current.id, occurrenceYear: current.year },
    ])

    const occurrences = await admins.findOccurrencesByAdmin(ADMIN_ID)

    expect(occurrences).toMatchObject([
      { id: current.id, year: current.year, courseAcronym: currentCourse!.acronym },
      { id: PAST_OCCURRENCE_ID, year: pastYear, courseAcronym: 'PAST' },
    ])
  })

  it('regression #1180: gives course scope every occurrence of that course, while the scope editor reads explicit rows', async () => {
    const [scopeOccurrence] = await listOccurrenceDetails()
    if (!scopeOccurrence) throw new Error('Run `bun run db:seed:demo` before the database tests')

    await createTestUsers([{ id: ADMIN_ID, name: 'DB Scope Admin', email: 'db-scope-admin@up.pt' }])
    await db.orm.public.AdminCourse.create({ userId: ADMIN_ID, courseId: scopeOccurrence.courseId })

    const expected = await db.orm.public.Occurrence.where((occurrence) =>
      occurrence.courseId.eq(scopeOccurrence.courseId),
    )
      .select('id', 'year')
      .all()
    const listed = await admins.findOccurrencesByAdmin(ADMIN_ID)
    const keysOf = (rows: Array<{ id: number; year: number }>) => rows.map((row) => `${row.id}:${row.year}`).sort()

    expect(keysOf(listed)).toEqual(keysOf(expected))
    expect(await admins.findAssignedOccurrencesByAdmin(ADMIN_ID)).toEqual([])
    expect((await admins.findAssignedCoursesByAdmin(ADMIN_ID)).map((course) => course.id)).toEqual([
      scopeOccurrence.courseId,
    ])
    expect(await admins.hasCourseScope(ADMIN_ID, scopeOccurrence.courseId)).toBe(true)
    expect(await admins.hasOccurrenceScope(ADMIN_ID, scopeOccurrence.id, scopeOccurrence.year)).toBe(true)

    const outside = await db.orm.public.Occurrence.where((occurrence) =>
      occurrence.courseId.neq(scopeOccurrence.courseId),
    )
      .select('id', 'year')
      .first()
    if (outside) {
      expect(await admins.hasOccurrenceScope(ADMIN_ID, outside.id, outside.year)).toBe(false)
    }
  })

  it('regression #1180: lets a SUPERUSER list every course and occurrence without scope rows', async () => {
    await createTestUsers([
      { id: ADMIN_ID, name: 'DB Scope Superuser', email: 'db-scope-super@up.pt', role: 'SUPERUSER' },
    ])

    const allCourses = await db.orm.public.Course.select('id').all()
    const allOccurrences = await db.orm.public.Occurrence.select('id', 'year').all()
    const keysOf = (rows: Array<{ id: number; year: number }>) => rows.map((row) => `${row.id}:${row.year}`).sort()

    expect((await admins.findCoursesByAdmin(ADMIN_ID)).map((course) => course.id).sort((a, b) => a - b)).toEqual(
      allCourses.map((course) => course.id).sort((a, b) => a - b),
    )
    expect(keysOf(await admins.findOccurrencesByAdmin(ADMIN_ID))).toEqual(keysOf(allOccurrences))
    expect((await admins.findAssignedCoursesByAdmin(ADMIN_ID)).length).toBe(0)
    expect(await admins.findAssignedOccurrencesByAdmin(ADMIN_ID)).toEqual([])
    expect(await admins.hasCourseScope(ADMIN_ID, allCourses[0]!.id)).toBe(true)
    expect(await admins.hasOccurrenceScope(ADMIN_ID, allOccurrences[0]!.id, allOccurrences[0]!.year)).toBe(true)
  })
})
