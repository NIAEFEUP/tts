import { beforeAll, expect, it } from 'bun:test'

import type { CourseUnitSemester, CourseUnitYear } from '@/domain/ports/course-unit.repository'
import { db } from '@/infrastructure/database/prisma'
import { createCourseRepository } from '@/infrastructure/database/repositories/prisma-course.repository'
import { createCourseUnitRepository } from '@/infrastructure/database/repositories/prisma-course-unit.repository'
import { createOccurrenceRepository } from '@/infrastructure/database/repositories/prisma-occurrence.repository'

import { describeDb } from './support/db-test-utils'

// Exercises the real Prisma implementations of the catalog read paths: courses
// (with their faculty join), course units, and occurrences (enriched with the
// course unit and filtered by year/semester). Read-only against the seeded
// catalog; run with `bun run test:db`.

type CourseRow = {
  id: number
  acronym: string
  name: string
  courseType: string
  year: number
  url: string
}

type CourseUnitRow = {
  id: number
  courseId: number
  acronym: string
  name: string
  semester: number
  courseUnitYear: number
}

type OccurrenceRow = {
  id: number
  courseUnitId: number
  courseId: number
  year: number
  ects: number
  url: string
  hash: string
}

describeDb('catalog repositories against the database', () => {
  const courses = createCourseRepository({ db })
  const courseUnits = createCourseUnitRepository({ db })
  const occurrences = createOccurrenceRepository({ db })

  let course: CourseRow
  let courseFaculties: string[]
  let unit: CourseUnitRow
  let occurrence: OccurrenceRow
  let occurrenceUnit: CourseUnitRow
  let coursesByFaculty: Map<number, string[]>
  let unitsById: Map<number, CourseUnitRow>
  let occurrenceRows: OccurrenceRow[]

  const required = <T>(candidate: T | undefined, message: string): T => {
    if (candidate === undefined) throw new Error(message)
    return candidate
  }

  beforeAll(async () => {
    const courseRows = (await db.orm.public.Course.select(
      'id',
      'acronym',
      'name',
      'courseType',
      'year',
      'url',
    ).all()) as CourseRow[]
    const links = await db.orm.public.FacultyCourse.select('courseId', 'facultyId').all()

    coursesByFaculty = new Map()
    for (const link of links) {
      const assigned = coursesByFaculty.get(link.courseId)
      if (assigned) assigned.push(link.facultyId)
      else coursesByFaculty.set(link.courseId, [link.facultyId])
    }

    course = required(
      courseRows.find((row) => (coursesByFaculty.get(row.id)?.length ?? 0) >= 1),
      'Seed a demo course offered by a faculty',
    )
    courseFaculties = courseFacultiesFor(course.id)

    const unitRows = (await db.orm.public.CourseUnit.select(
      'id',
      'courseId',
      'acronym',
      'name',
      'semester',
      'courseUnitYear',
    ).all()) as CourseUnitRow[]
    unitsById = new Map(unitRows.map((row) => [row.id, row]))
    unit = required(unitRows[0], 'Seed a demo course unit')

    occurrenceRows = (await db.orm.public.Occurrence.select(
      'id',
      'courseUnitId',
      'courseId',
      'year',
      'ects',
      'url',
      'hash',
    ).all()) as OccurrenceRow[]
    // Pick an occurrence whose unit is owned by the same course, so the
    // course + semester filter can reach it.
    occurrence = required(
      occurrenceRows.find((row) => unitsById.get(row.courseUnitId)?.courseId === row.courseId),
      'Seed a demo occurrence whose unit belongs to the same course',
    )
    occurrenceUnit = required(unitsById.get(occurrence.courseUnitId), 'The seeded occurrence has no unit')
  })

  function courseFacultiesFor(courseId: number): string[] {
    return [...(coursesByFaculty.get(courseId) ?? [])].sort()
  }

  it('returns a course with every offering faculty, sorted', async () => {
    const result = await courses.findById(course.id)

    expect(result).toMatchObject(course)
    expect(result?.faculties.slice().sort()).toEqual(courseFaculties)
  })

  it('returns null for an unknown course id', async () => {
    expect(await courses.findById(2147483647)).toBeNull()
  })

  it('filters courses by year and keeps the acronym ordering', async () => {
    const result = await courses.findAll({ year: course.year })
    const expected = await db.orm.public.Course.where({ year: course.year })
      .select('acronym')
      .orderBy((row) => row.acronym.asc())
      .all()

    expect(result.length).toBeGreaterThan(0)
    expect(result.every((row) => row.year === course.year)).toBe(true)
    expect(result.some((row) => row.id === course.id)).toBe(true)
    expect(result.map((row) => row.acronym)).toEqual(expected.map((row) => row.acronym))
  })

  it('filters courses by faculty and returns all offering faculties', async () => {
    const faculty = courseFaculties[0]!
    const result = await courses.findAll({ faculty })

    expect(result.length).toBeGreaterThan(0)
    expect(result.every((row) => row.faculties.includes(faculty))).toBe(true)
    expect(result.some((row) => row.id === course.id)).toBe(true)
  })

  it('combines the year and faculty filters', async () => {
    const faculty = courseFaculties[0]!
    const result = await courses.findAll({ year: course.year, faculty })

    expect(result.length).toBeGreaterThan(0)
    expect(result.every((row) => row.year === course.year && row.faculties.includes(faculty))).toBe(true)
    expect(result.some((row) => row.id === course.id)).toBe(true)
  })

  it('answers an empty list for a faculty that offers nothing', async () => {
    expect(await courses.findAll({ faculty: 'NOPE' })).toEqual([])
  })

  it('lists every course ordered by acronym', async () => {
    const result = await courses.findAll()
    const expected = await db.orm.public.Course.select('acronym')
      .orderBy((row) => row.acronym.asc())
      .all()

    expect(result).toHaveLength(expected.length)
    expect(result.map((row) => row.acronym)).toEqual(expected.map((row) => row.acronym))
  })

  it('returns a course unit with its semester and curricular year narrowed', async () => {
    expect(await courseUnits.findById(unit.id)).toEqual({
      id: unit.id,
      courseId: unit.courseId,
      acronym: unit.acronym,
      name: unit.name,
      semester: unit.semester as CourseUnitSemester,
      courseUnitYear: unit.courseUnitYear as CourseUnitYear,
    })
    expect([1, 2]).toContain(unit.semester)
    expect([1, 2, 3, 4, 5, 6]).toContain(unit.courseUnitYear)
  })

  it('returns null for an unknown course unit id', async () => {
    expect(await courseUnits.findById(2147483647)).toBeNull()
  })

  it('lists a course units ordered by acronym', async () => {
    const result = await courseUnits.findByCourse(unit.courseId)
    const expected = await db.orm.public.CourseUnit.where({ courseId: unit.courseId })
      .select('acronym')
      .orderBy((row) => row.acronym.asc())
      .all()

    expect(result.length).toBeGreaterThan(0)
    expect(result.every((row) => row.courseId === unit.courseId)).toBe(true)
    expect(result.some((row) => row.id === unit.id)).toBe(true)
    expect(result.map((row) => row.acronym)).toEqual(expected.map((row) => row.acronym))
  })

  it('answers an empty list for a course without course units', async () => {
    expect(await courseUnits.findByCourse(2147483647)).toEqual([])
  })

  it('lists every occurrence of a course unit, newest year first then id', async () => {
    const expected = occurrenceRows
      .filter((row) => row.courseUnitId === occurrenceUnit.id)
      .sort((a, b) => b.year - a.year || a.id - b.id)

    expect(await occurrences.findByCourseUnit(occurrenceUnit.id)).toEqual(expected)
  })

  it('lists a course occurrences enriched with the course unit fields', async () => {
    const result = await occurrences.findByCourse(occurrence.courseId)

    expect(result.length).toBeGreaterThan(0)
    expect(result.map((row) => `${row.id}:${row.year}`)).toEqual(
      result
        .map((row) => `${row.id}:${row.year}`)
        .slice()
        .sort((a, b) => {
          const [aId, aYear] = a.split(':').map(Number)
          const [bId, bYear] = b.split(':').map(Number)
          return bYear! - aYear! || aId! - bId!
        }),
    )

    for (const row of result) {
      const linkedUnit = required(unitsById.get(row.courseUnitId), `Occurrence ${row.id} has no unit`)
      expect(row).toMatchObject({
        acronym: linkedUnit.acronym,
        name: linkedUnit.name,
        courseUnitYear: linkedUnit.courseUnitYear,
      })
    }
  })

  it('filters a course occurrences by academic year', async () => {
    const result = await occurrences.findByCourse(occurrence.courseId, { year: occurrence.year })

    expect(result.length).toBeGreaterThan(0)
    expect(result.every((row) => row.year === occurrence.year)).toBe(true)
  })

  it('filters a course occurrences by semester', async () => {
    const semester = occurrenceUnit.semester as 1 | 2
    const result = await occurrences.findByCourse(occurrence.courseId, { semester })

    expect(result.length).toBeGreaterThan(0)
    for (const row of result) {
      expect(unitsById.get(row.courseUnitId)?.semester).toBe(semester)
    }
  })

  it('combines the year and semester filters', async () => {
    const semester = occurrenceUnit.semester as 1 | 2
    const result = await occurrences.findByCourse(occurrence.courseId, {
      year: occurrence.year,
      semester,
    })

    expect(result.every((row) => row.year === occurrence.year)).toBe(true)
    for (const row of result) {
      expect(unitsById.get(row.courseUnitId)?.semester).toBe(semester)
    }
  })

  it('reads one occurrence by its composite (id, year) key', async () => {
    expect(await occurrences.findById(occurrence.id, occurrence.year)).toEqual({
      ...occurrence,
      acronym: occurrenceUnit.acronym,
      name: occurrenceUnit.name,
      courseUnitYear: occurrenceUnit.courseUnitYear as CourseUnitYear,
    })
    expect(await occurrences.findById(occurrence.id, 1900)).toBeNull()
  })

  it('returns hashes ordered by id then newest year, ignoring unknown ids', async () => {
    const ids = [...new Set([occurrence.id, ...occurrenceRows.slice(0, 2).map((row) => row.id)])]
    const expected = await db.orm.public.Occurrence.where((row) => row.id.in(ids))
      .select('id', 'year', 'hash')
      .orderBy([(row) => row.id.asc(), (row) => row.year.desc()])
      .all()

    expect(await occurrences.findHashesByIds(ids)).toEqual(expected)
    expect(await occurrences.findHashesByIds([])).toEqual([])
    expect(await occurrences.findHashesByIds([2147483647])).toEqual([])
  })
})
