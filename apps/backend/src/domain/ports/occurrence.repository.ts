// Read-side port for occurrences — the concrete instances of an abstract
// course unit. Routes depend on this interface; the Prisma implementation
// lives in `infrastructure/database/repositories/`.
//
// An occurrence is the (course unit, course, academic year, semester) tuple:
// the place where a course unit is actually taught. It owns the classes,
// schedule, semester, exchange periods, and admin scope that the abstract
// `CourseUnit` does not. A unit taught in both semesters has one occurrence per
// semester, even within the same academic year.

import type { CourseUnitSemester, CourseUnitYear } from './course-unit.repository'

/**
 * A concrete offering of a course unit. `id` is the Sigarra occurrence id and
 * is only unique per academic year — the row's real key is `(id, year)`.
 */
export type Occurrence = {
  id: number
  courseUnitId: number
  courseId: number
  year: number
  semester: CourseUnitSemester
  ects: number
  url: string
  hash: string
}

/**
 * An occurrence joined with the fields of its abstract course unit. Returned by
 * `findByCourse` and `findById` so the endpoints can include the unit's
 * human-readable name, acronym, and curricular year without a separate
 * round-trip.
 */
export type OccurrenceWithUnit = Occurrence & {
  acronym: string
  name: string
  /** Curricular year of the unit in its course plan — see `CourseUnit`. */
  courseUnitYear: CourseUnitYear
}

/**
 * Optional filters for listing occurrences of a course. Both narrow the
 * result when provided; omitting either returns occurrences for all values of
 * that dimension.
 */
export type OccurrenceFilter = {
  year?: number
  /**
   * Which semester to keep. `semester` lives on `Occurrence`, so this filters
   * the occurrence row directly — a unit taught in both semesters has one
   * occurrence per semester.
   */
  semester?: CourseUnitSemester
}

/** How much catalog data exists for one `(year, semester)` term. */
export type TermReadiness = {
  /** Distinct courses with at least one occurrence in the term. */
  courses: number
  /** Total occurrences in the catalog for the term. */
  occurrences: number
  /** Occurrences with a non-null classesSyncedAt (classes/schedule already synced). */
  classesSynced: number
}

/**
 * The repository contract. All methods return Promises because database
 * operations are async — they take time to complete.
 *
 *   findByCourseUnit(id)            → used by GET /v1/course-units/:id/occurrences
 *   findByCourse(courseId, filter)  → used by GET /v1/courses/:id/occurrences
 *   findById(id, year)              → used by GET /v1/occurrences/:id
 */
export type OccurrenceRepository = {
  /**
   * Every occurrence of a course unit, across courses and academic years.
   * Ordered by year (newest first). An empty list is not an error.
   */
  findByCourseUnit(courseUnitId: number): Promise<Occurrence[]>

  /**
   * Occurrences for a course, optionally narrowed by academic year and/or
   * semester. Ordered by year (newest first). An empty list is not an error.
   * Each row includes the course unit's `acronym`, `name`, and
   * `courseUnitYear` so the picker needs no second round-trip.
   */
  findByCourse(courseId: number, filter?: OccurrenceFilter): Promise<OccurrenceWithUnit[]>

  /**
   * Single occurrence looked up by its composite primary key `(id, year)`.
   * Returns `null` when no row matches — the route turns this into a 404.
   * The result includes the course unit's `acronym`, `name`, and
   * `courseUnitYear` so the endpoint can return the enriched shape without a
   * separate query.
   */
  findById(id: number, year: number): Promise<OccurrenceWithUnit | null>

  /** Hashes for every matching (id, year), ordered by id and then newest year. */
  findHashesByIds(ids: number[]): Promise<Pick<Occurrence, 'id' | 'year' | 'hash'>[]>

  /** Catalog coverage for one academic term: distinct courses and occurrences. */
  countForTerm(year: number, semester: CourseUnitSemester): Promise<TermReadiness>
}
