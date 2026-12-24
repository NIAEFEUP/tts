import { and } from '@prisma/orm-postgres/orm-client'

import type { Occurrence, OccurrenceRepository, OccurrenceWithUnit } from '@/domain/ports/occurrence.repository'
import type { Db } from '@/infrastructure/database/prisma'

import { toCourseUnitSemester } from './course-unit-mapper'
import { COURSE_UNIT_COLUMNS, toOccurrenceWithUnit } from './occurrence-with-unit'

/**
 * The columns each full occurrence read projects. One source of truth:
 * a column added or renamed in `contract.prisma` is fixed here once, and all
 * three reads pick it up. `as const` keeps the literal tuple so `.select(...)`
 * stays checked against the contract; `satisfies readonly (keyof Occurrence)[]`
 * ties the list to the port, so dropping or renaming a DTO field fails here
 * instead of at each call site.
 */
const OCCURRENCE_COLUMNS = [
  'id',
  'courseUnitId',
  'courseId',
  'year',
  'semester',
  'ects',
  'url',
  'hash',
] as const satisfies readonly (keyof Occurrence)[]

/**
 * Single occurrence by its composite primary key `(id, year)`, joined with the
 * course unit's human-readable fields so the endpoint needs no second
 * round-trip.
 */
const findOccurrenceWithUnit = (db: Db, id: number, year: number) =>
  db.orm.public.Occurrence.where((occurrence) => and(occurrence.id.eq(id), occurrence.year.eq(year)))
    .include('courseUnit', (unit) => unit.select(...COURSE_UNIT_COLUMNS))
    .select(...OCCURRENCE_COLUMNS)
    .first()

/**
 * Prisma implementation of `OccurrenceRepository`.
 *
 * An `Occurrence` row is the concrete (course unit, course, academic year,
 * semester) tuple — the place where a course unit is actually taught. Its
 * primary key is the composite `(id, year)`, because Sigarra reuses the same
 * occurrence id across academic years, so `id` alone is not unique. A unit
 * taught in both semesters has two occurrences in the same year.
 *
 * This is a factory function: it receives a database connection and returns
 * an object matching the OccurrenceRepository interface. The route never calls
 * this directly — it's wired up in main.ts via createRepositories(db).
 */
export function createOccurrenceRepository({ db }: { db: Db }): OccurrenceRepository {
  return {
    // GET /v1/course-units/:id/occurrences — every occurrence of one abstract
    // course unit, across every course and academic year it is taught in.
    async findByCourseUnit(courseUnitId) {
      const rows = await db.orm.public.Occurrence.where((occurrence) => occurrence.courseUnitId.eq(courseUnitId))
        .select(...OCCURRENCE_COLUMNS)
        .orderBy([(occurrence) => occurrence.year.desc(), (occurrence) => occurrence.id.asc()])
        .all()

      return rows.map((row) => ({ ...row, semester: toCourseUnitSemester(row.semester) }))
    },

    // GET /v1/courses/:id/occurrences — occurrences for one course, optionally
    // narrowed by academic year and/or semester. Both live on Occurrence
    // directly, so each filter narrows the same row. Chained `.where()` clauses
    // AND-compose, so each optional filter is added only when provided rather
    // than building a single combined expression.
    async findByCourse(courseId, filter = {}) {
      const { year, semester } = filter

      let query = db.orm.public.Occurrence.where((occurrence) => occurrence.courseId.eq(courseId))
        .include('courseUnit', (unit) => unit.select(...COURSE_UNIT_COLUMNS))
        .select(...OCCURRENCE_COLUMNS)

      if (year !== undefined) {
        query = query.where((occurrence) => occurrence.year.eq(year))
      }

      if (semester !== undefined) {
        query = query.where((occurrence) => occurrence.semester.eq(semester))
      }

      const rows = await query
        .orderBy([(occurrence) => occurrence.year.desc(), (occurrence) => occurrence.id.asc()])
        .all()

      return rows.map(toOccurrenceWithUnit)
    },

    // GET /v1/occurrences/:id — single occurrence by its composite primary
    // key `(id, year)`. Returns null when no row matches — the route turns
    // this into a 404.
    async findById(id, year): Promise<OccurrenceWithUnit | null> {
      const occurrence = await findOccurrenceWithUnit(db, id, year)

      return occurrence ? toOccurrenceWithUnit(occurrence) : null
    },

    async findHashesByIds(ids) {
      if (ids.length === 0) return []

      return db.orm.public.Occurrence.where((occurrence) => occurrence.id.in(ids))
        .select('id', 'year', 'hash')
        .orderBy([(occurrence) => occurrence.id.asc(), (occurrence) => occurrence.year.desc()])
        .all()
    },

    async countForTerm(year, semester) {
      const rows = await db.orm.public.Occurrence.where((occurrence) =>
        and(occurrence.year.eq(year), occurrence.semester.eq(semester)),
      )
        .select('courseId', 'classesSyncedAt')
        .all()

      return {
        courses: new Set(rows.map((row) => row.courseId)).size,
        occurrences: rows.length,
        classesSynced: rows.filter((row) => row.classesSyncedAt !== null).length,
      }
    },
  }
}
