// Read-side port for the abstract course-unit catalog. Routes depend on this
// interface; the Prisma implementation lives in
// `infrastructure/database/repositories/`.
//
// A course unit is the abstract, year-agnostic template ("BD" — Bases de
// Dados). The concrete, per-year and per-course facts (semester, classes,
// schedule, periods, admin scope) live on `Occurrence` — see
// `occurrence.repository.ts`.

/**
 * The two semesters an occurrence can be taught in. The catalog only exposes
 * 1 or 2 — narrowing the loosely-typed database column here keeps that
 * invariant visible to every layer that consumes an occurrence or a
 * course-unit filter.
 */
export type CourseUnitSemester = 1 | 2

/**
 * The curricular years a Sigarra course plan can have (1..6). The catalog never
 * exposes a value outside this range — narrowing the loosely-typed database
 * column here keeps that invariant visible to every layer that consumes a
 * `CourseUnit`.
 */
export type CourseUnitYear = 1 | 2 | 3 | 4 | 5 | 6

/**
 * An abstract course unit. It owns no classes, periods, semesters, or
 * enrollments — only `Occurrence` rows do. `courseId` is the course that
 * offers the unit; the unit's occurrences may additionally span other courses,
 * years, and semesters.
 */
export type CourseUnit = {
  id: number
  courseId: number
  acronym: string
  name: string
  /**
   * Curricular year of the unit in its course plan (1..6) — "BD is a 2nd-year
   * unit". A plan-level position, distinct from `Occurrence.year`, the academic
   * year the unit is taught in.
   */
  courseUnitYear: CourseUnitYear
}

/**
 * The repository contract. All methods return Promises because database
 * operations are async — they take time to complete.
 *
 *   findById(id)        → used by GET /v1/course-units/:id
 *   findByCourse(id)    → used by GET /v1/courses/:id/units
 */
export type CourseUnitRepository = {
  /** Course unit for an exact id match, or `null` if none exists (route → 404). */
  findById(id: number): Promise<CourseUnit | null>

  /** Units offered by a course, ordered by acronym. An empty list is not an error. */
  findByCourse(courseId: number): Promise<CourseUnit[]>
}
