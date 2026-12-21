// Core for `bun run catalog:ingest` — `src/scripts/ingest-catalog.ts` is the
// runnable entry and adds the connection layer on top of this file.
// Everything exported here takes its effects as parameters — a dump path, a
// transaction — so the unit tests (tests/scripts/ingest-catalog.test.ts)
// exercise validation, planning, the write layer and stale reporting without
// any database: a temp SQLite dump for reading, a tiny fake tx for applying.
// `writeV5Dump` is test/probing infrastructure: it builds a spec-exact v5
// dump on disk and is used by nothing in production.
//
// THE DUMP. The scraper (NIAEFEUP/uporto-schedule-scrapper) emits a SQLite
// "v5" database copied to the repo root as `database.db`, with six tables:
//
//   faculty         (acronym PK, name?)          — one row per faculty
//   course           (id PK, …)                   — Sigarra course id, per year
//   faculty_course   (faculty_id, course_id) PK  — m2m
//   course_unit      (course_id, sigarra_uc_id) PK — the abstract subject
//   occurrence       (id, year) PK                — pv_ocorrencia_id + year,
//                                                   including `semester`
//   meta             scrape_year / scraped_at / schema_version
//
// Sigarra can create more than one occurrence for the same course unit in the
// same academic year — one per semester for a unit taught in both — so
// (course_id, sigarra_uc_id, year) is NOT a key and the dump may legitimately
// carry two occurrence rows for it.
//
// Scraper guarantees this module validates (they are promises, not accidents
// to silently forgive): text values are trimmed at source; `ects` is REAL;
// `course_unit_year` is an integer in 1..6; `semester` is 1 or 2;
// `course_type` is one of L | MI | M | D (Sigarra's pv_tipo_cur_sigla, degree
// cycles only); every occurrence has a matching course_unit row on
// (course_id, sigarra_uc_id); `hash` is currently always '' (no producer
// exists yet — real per-occurrence hashes belong to the schedule sync, not to
// this catalog ingest), so the ingest neither compares nor writes it and any
// hash a future sync stores survives an ingest. The `meta` table is read for
// logging (scrape_year) and never ingested.
//
// COURSE-UNIT MATCHING (the one delicate rule). The ingest never deletes, so
// a dump unit must reuse the existing Postgres row whenever there is one:
//
//   1. by (courseId, sigarraUcId) — the v5 natural key, once the Postgres row
//      already carries the id (a previous v4/v5 ingest wrote it);
//   2. else by (courseId, acronym) — the pre-v4 natural key, so units created
//      before the id existed are adopted, not duplicated.
//      The fallback only claims rows whose sigarraUcId is null: a row that
//      already carries a different id is never re-matched — the dump unit
//      creates its own row and the old one surfaces in the stale report.
//      Because the pre-v4 scraper stored acronyms with dots replaced by
//      underscores ('A.B' as 'A_B'), a dump acronym also matches the
//      underscored form.
//
// A match is only taken when it is unambiguous: two or more candidate rows
// mean the dump unit is skipped with a reason instead of guessed at. A
// Postgres row can be claimed by at most one dump unit — the second of two
// dump units sharing the legacy natural key creates its own row rather than
// having both collapse onto the same one.

import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'

// --- dump row types ----------------------------------------------------------

// Raw rows mirror what bun:sqlite actually returns, not what the DDL
// declares: SQLite columns have type *affinity*, not type enforcement, so a
// REAL column can hold comma-decimal TEXT (the pre-v4 scraper's wart) and an
// INTEGER column can keep non-numeric TEXT. Only the columns the validation
// rules police are typed loosely; the rest trust the v5 DDL (rowid PKs are
// always integers, NOT NULL is enforced on insert).

export type RawFaculty = { acronym: string; name: string | null }
export type RawCourse = {
  id: number
  acronym: string
  name: string
  courseType: string
  year: number
  url: string
}
export type RawFacultyCourse = { facultyId: string; courseId: number }
export type RawCourseUnit = {
  courseId: number
  sigarraUcId: number
  acronym: string
  name: string
  courseUnitYear: number | string
}
export type RawOccurrence = {
  id: number
  year: number
  courseId: number
  sigarraUcId: number
  semester: number
  ects: number | string | null
  url: string
  hash: string
}

export type RawDump = {
  faculties: RawFaculty[]
  courses: RawCourse[]
  facultyCourses: RawFacultyCourse[]
  courseUnits: RawCourseUnit[]
  occurrences: RawOccurrence[]
}

// Rows after validation — the shapes the plan and the Postgres layer consume.

export const COURSE_TYPES = ['L', 'MI', 'M', 'D'] as const
export type CourseType = (typeof COURSE_TYPES)[number]

export type FacultyDump = RawFaculty
export type CourseDump = {
  id: number
  acronym: string
  name: string
  courseType: CourseType
  year: number
  url: string
}
export type FacultyCourseDump = RawFacultyCourse
export type CourseUnitDump = {
  courseId: number
  sigarraUcId: number
  acronym: string
  name: string
  courseUnitYear: number
}
export type OccurrenceDump = {
  id: number
  year: number
  courseId: number
  sigarraUcId: number
  semester: number
  ects: number
  url: string
  hash: string
}

export type Dump = {
  faculties: FacultyDump[]
  courses: CourseDump[]
  facultyCourses: FacultyCourseDump[]
  courseUnits: CourseUnitDump[]
  occurrences: OccurrenceDump[]
}

// --- current Postgres state (what the entry reads before planning) -----------

export type DbState = {
  faculties: Array<{ acronym: string; name: string | null }>
  courses: Array<{ id: number; acronym: string; name: string; courseType: string; year: number; url: string }>
  facultyCourses: Array<{ facultyId: string; courseId: number }>
  courseUnits: Array<{
    id: number
    courseId: number
    acronym: string
    name: string
    courseUnitYear: number
    sigarraUcId: number | null
  }>
  occurrences: Array<{
    id: number
    year: number
    courseUnitId: number
    courseId: number
    semester: number
    ects: number
    url: string
    hash: string
  }>
}

// --- plan shapes --------------------------------------------------------------

export type FacultyAction = { kind: 'create' } | { kind: 'update' } | { kind: 'unchanged' }
export type CourseAction = { kind: 'create' } | { kind: 'update' } | { kind: 'unchanged' }
export type CourseUnitAction =
  | { kind: 'create' }
  | { kind: 'update'; rowId: number }
  | { kind: 'unchanged'; rowId: number }
  | { kind: 'skip'; reason: string }
export type OccurrenceAction =
  | { kind: 'create'; unitKey: string }
  | { kind: 'update'; unitKey: string }
  | { kind: 'unchanged' }
  | { kind: 'skip'; reason: string }

export type CatalogPlan = {
  faculties: Array<{ faculty: FacultyDump; action: FacultyAction }>
  courses: Array<{ course: CourseDump; action: CourseAction }>
  facultyCourseCreates: FacultyCourseDump[]
  facultyCourseLinksAlreadyPresent: number
  courseUnits: Array<{ unit: CourseUnitDump; action: CourseUnitAction }>
  occurrences: Array<{ occurrence: OccurrenceDump; action: OccurrenceAction }>
  stale: { courses: number; courseUnits: number }
}

export type EntityCounts = { created: number; updated: number; unchanged: number }

export type CatalogPlanSummary = {
  faculties: EntityCounts
  courses: EntityCounts
  facultyCourseLinks: { created: number; alreadyPresent: number }
  courseUnits: EntityCounts & { skipped: number }
  occurrences: EntityCounts & { skipped: number }
  stale: { courses: number; courseUnits: number }
}

// --- keys ---------------------------------------------------------------------

/** The v5 course-unit natural key: one abstract subject within one course. */
export function unitKey(courseId: number, sigarraUcId: number): string {
  return `${courseId}:${sigarraUcId}`
}

/** The pre-v4 natural key — what `catalog:sync-years` matches on. */
function naturalUnitKey(courseId: number, acronym: string): string {
  return `${courseId}:${acronym}`
}

// --- validation ---------------------------------------------------------------

function isCourseType(value: string): value is CourseType {
  return (COURSE_TYPES as readonly string[]).includes(value)
}

/** `course_unit_year` is Sigarra's curricular year in the course plan. */
function isCourseUnitYear(value: number | string): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6
}

/** v5 stores ects as REAL; text or null means a pre-v5 or broken dump. */
function isEcts(value: number | string | null): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Semester is 1 or 2 — Sigarra creates one occurrence per semester when needed. */
function isSemester(value: number): value is number {
  return value === 1 || value === 2
}

/**
 * Check every promise the v5 scraper makes, collecting ALL problems into one
 * listing (a dump that fails twice should be fixed in one round, not two).
 * Returns the narrowed rows only when every check passed — the type guards
 * below are what turn `number | string` columns back into plain numbers.
 */
export function validateDump(raw: RawDump): { problems: string[]; dump: Dump | null } {
  const problems: string[] = []

  // Presence sets answer "does the dump reference something it also
  // contains?" — a row can be present yet invalid, and its dependents must
  // not double-report the same root cause. The narrowed arrays below answer
  // "which rows may be ingested".
  const facultyAcronyms = new Set(raw.faculties.map((faculty) => faculty.acronym))
  const courseIds = new Set(raw.courses.map((course) => course.id))
  const unitKeysPresent = new Set(raw.courseUnits.map((unit) => unitKey(unit.courseId, unit.sigarraUcId)))

  for (const faculty of raw.faculties) {
    if (faculty.acronym.trim() === '') problems.push('faculty: acronym is empty')
  }

  const courses: CourseDump[] = []
  for (const course of raw.courses) {
    if (!isCourseType(course.courseType)) {
      problems.push(
        `course ${course.id} (${course.acronym}): course_type "${course.courseType}" is not one of ${COURSE_TYPES.join(', ')}`,
      )
      continue
    }
    if (course.acronym.trim() === '') problems.push(`course ${course.id}: acronym is empty`)
    if (course.name.trim() === '') problems.push(`course ${course.id} (${course.acronym}): name is empty`)
    if (course.url.trim() === '') problems.push(`course ${course.id} (${course.acronym}): url is empty`)
    // The guard above narrowed courseType; restating it types the pushed row.
    courses.push({ ...course, courseType: course.courseType })
  }

  for (const link of raw.facultyCourses) {
    if (!facultyAcronyms.has(link.facultyId)) {
      problems.push(
        `faculty_course (faculty "${link.facultyId}", course ${link.courseId}): faculty is not in the dump's faculty table`,
      )
    }
    if (!courseIds.has(link.courseId)) {
      problems.push(
        `faculty_course (faculty "${link.facultyId}", course ${link.courseId}): course is not in the dump's course table`,
      )
    }
  }

  const seenUnitKeys = new Set<string>()
  const courseUnits: CourseUnitDump[] = []
  for (const unit of raw.courseUnits) {
    const label = `course_unit (course ${unit.courseId}, sigarra uc ${unit.sigarraUcId}, "${unit.acronym}")`
    if (!isCourseUnitYear(unit.courseUnitYear)) {
      problems.push(`${label}: course_unit_year must be an integer in 1..6, got ${JSON.stringify(unit.courseUnitYear)}`)
      continue
    }
    const key = unitKey(unit.courseId, unit.sigarraUcId)
    if (seenUnitKeys.has(key)) problems.push(`${label}: duplicate rows for (course_id, sigarra_uc_id)`)
    else seenUnitKeys.add(key)
    if (!courseIds.has(unit.courseId)) problems.push(`${label}: course is not in the dump's course table`)
    if (unit.acronym.trim() === '') problems.push(`${label}: acronym is empty`)
    if (unit.name.trim() === '') problems.push(`${label}: name is empty`)
    // The guard above narrowed courseUnitYear; restating it types the pushed row.
    courseUnits.push({ ...unit, courseUnitYear: unit.courseUnitYear })
  }

  const occurrencesByIdYear = new Map<string, RawOccurrence[]>()
  const occurrences: OccurrenceDump[] = []
  const occurrencesByUnitSemester = new Map<string, RawOccurrence[]>()
  for (const occurrence of raw.occurrences) {
    const label = `occurrence ${occurrence.id}/${occurrence.year} (course ${occurrence.courseId})`
    if (!isSemester(occurrence.semester)) {
      problems.push(`${label}: semester must be 1 or 2, got ${JSON.stringify(occurrence.semester)}`)
    }
    if (!isEcts(occurrence.ects)) {
      problems.push(
        `${label}: ects must be a number, got ${occurrence.ects === null ? 'null' : JSON.stringify(occurrence.ects)}`,
      )
    }
    if (!isSemester(occurrence.semester) || !isEcts(occurrence.ects)) continue
    if (!unitKeysPresent.has(unitKey(occurrence.courseId, occurrence.sigarraUcId))) {
      problems.push(
        `${label}: no course_unit row for (course_id ${occurrence.courseId}, sigarra_uc_id ${occurrence.sigarraUcId})`,
      )
    }
    if (occurrence.url.trim() === '') problems.push(`${label}: url is empty`)
    const key = `${occurrence.id}:${occurrence.year}`
    const group = occurrencesByIdYear.get(key) ?? []
    group.push(occurrence)
    occurrencesByIdYear.set(key, group)
    const unitSemesterKey = `${occurrence.courseId}:${occurrence.sigarraUcId}:${occurrence.year}:${occurrence.semester}`
    const unitGroup = occurrencesByUnitSemester.get(unitSemesterKey) ?? []
    unitGroup.push(occurrence)
    occurrencesByUnitSemester.set(unitSemesterKey, unitGroup)
    // The guards above narrowed semester and ects; restating them types the
    // pushed row.
    occurrences.push({ ...occurrence, semester: occurrence.semester, ects: occurrence.ects })
  }
  for (const [key, group] of occurrencesByIdYear) {
    if (group.length < 2) continue
    const courseIdsInGroup = [...new Set(group.map((o) => o.courseId))]
    const differing = courseIdsInGroup.length > 1 ? ` (courses ${courseIdsInGroup.join(', ')})` : ''
    problems.push(`occurrence ${key}: duplicate rows for (id, year)${differing}`)
  }
  // At most one occurrence per (unit, course, year, semester): two semesters
  // are legal, two rows in the SAME semester are a data error.
  for (const [key, group] of occurrencesByUnitSemester) {
    if (group.length < 2) continue
    problems.push(
      `occurrence ${key}: ids ${group.map((o) => o.id).join(', ')} share one (course, sigarra_uc_id, year, semester); ` +
        'the contract allows one occurrence per semester',
    )
  }

  if (problems.length > 0) return { problems, dump: null }

  return {
    problems,
    dump: {
      faculties: raw.faculties,
      courses,
      facultyCourses: raw.facultyCourses,
      courseUnits,
      occurrences,
    },
  }
}

// --- planning -----------------------------------------------------------------

/**
 * Turn the validated dump plus the current Postgres state into upsert
 * actions. Pure: no query, no write, no clock. The executor in the entry
 * file replays these actions inside one transaction; anything not listed
 * here (users, classes, enrollments, exchanges, planner state) is by
 * construction untouched, and nothing is ever deleted.
 */
export function planCatalog(db: DbState, dump: Dump): CatalogPlan {
  const dbFacultyByAcronym = new Map(db.faculties.map((faculty) => [faculty.acronym, faculty]))
  const faculties = dump.faculties.map((faculty) => {
    const existing = dbFacultyByAcronym.get(faculty.acronym)
    if (!existing) return { faculty, action: { kind: 'create' } as FacultyAction }
    const action: FacultyAction = existing.name === faculty.name ? { kind: 'unchanged' } : { kind: 'update' }
    return { faculty, action }
  })

  const dbCourseById = new Map(db.courses.map((course) => [course.id, course]))
  const courses = dump.courses.map((course) => {
    const existing = dbCourseById.get(course.id)
    if (!existing) return { course, action: { kind: 'create' } as CourseAction }
    const changed =
      existing.acronym !== course.acronym ||
      existing.name !== course.name ||
      existing.courseType !== course.courseType ||
      existing.year !== course.year ||
      existing.url !== course.url
    const action: CourseAction = changed ? { kind: 'update' } : { kind: 'unchanged' }
    return { course, action }
  })

  const dbLinks = new Set(db.facultyCourses.map((link) => `${link.facultyId}:${link.courseId}`))
  const facultyCourseCreates = dump.facultyCourses.filter((link) => !dbLinks.has(`${link.facultyId}:${link.courseId}`))
  const facultyCourseLinksAlreadyPresent = dump.facultyCourses.length - facultyCourseCreates.length

  // Index the existing units by both natural keys. The sigarra index holds
  // rows that carry the id; the legacy index holds only true pre-v4 rows
  // (sigarraUcId null) — a row that already has an id is never re-matched
  // through the fallback, so a dump unit with a reissued id creates its own
  // row and the old one is left for the stale report.
  const unitsBySigarra = new Map<string, DbState['courseUnits']>()
  const unitsByNatural = new Map<string, DbState['courseUnits']>()
  for (const row of db.courseUnits) {
    if (row.sigarraUcId !== null) {
      const key = unitKey(row.courseId, row.sigarraUcId)
      const list = unitsBySigarra.get(key) ?? []
      list.push(row)
      unitsBySigarra.set(key, list)
      continue
    }
    const naturalKey = naturalUnitKey(row.courseId, row.acronym)
    const list = unitsByNatural.get(naturalKey) ?? []
    list.push(row)
    unitsByNatural.set(naturalKey, list)
  }

  // Pre-v4 rows carry no sigarraUcId, so the acronym fallback has to be careful
  // about ambiguity on both sides: several incoming v5 units can share one
  // acronym, and a legacy row's existing occurrences (same (id, year) identity
  // as the dump's) can identify which incoming unit owns it.
  const dumpUnitByOccurrence = new Map<string, string>()
  for (const occurrence of dump.occurrences) {
    dumpUnitByOccurrence.set(
      `${occurrence.id}:${occurrence.year}`,
      unitKey(occurrence.courseId, occurrence.sigarraUcId),
    )
  }
  const dbOccurrencesByUnitId = new Map<number, typeof db.occurrences>()
  for (const occurrence of db.occurrences) {
    const list = dbOccurrencesByUnitId.get(occurrence.courseUnitId) ?? []
    list.push(occurrence)
    dbOccurrencesByUnitId.set(occurrence.courseUnitId, list)
  }
  const legacyOwnerByRowId = new Map<number, string>()
  for (const row of db.courseUnits) {
    if (row.sigarraUcId !== null) continue
    const owners = new Set<string>()
    for (const occurrence of dbOccurrencesByUnitId.get(row.id) ?? []) {
      const owner = dumpUnitByOccurrence.get(`${occurrence.id}:${occurrence.year}`)
      if (owner !== undefined) owners.add(owner)
    }
    if (owners.size === 1) legacyOwnerByRowId.set(row.id, [...owners][0]!)
    else if (owners.size > 1) legacyOwnerByRowId.set(row.id, 'ambiguous')
  }

  const dumpIncomingByExactKey = new Map<string, number>()
  const dumpIncomingByNormalizedKey = new Map<string, number>()
  for (const unit of dump.courseUnits) {
    const exactKey = naturalUnitKey(unit.courseId, unit.acronym)
    dumpIncomingByExactKey.set(exactKey, (dumpIncomingByExactKey.get(exactKey) ?? 0) + 1)
    const normalizedKey = naturalUnitKey(unit.courseId, unit.acronym.replaceAll('.', '_'))
    dumpIncomingByNormalizedKey.set(normalizedKey, (dumpIncomingByNormalizedKey.get(normalizedKey) ?? 0) + 1)
  }

  const naturalAmbiguityReason = (
    candidates: DbState['courseUnits'],
    incomingCount: number,
    acronym: string,
  ): string => {
    const parts: string[] = []
    if (candidates.length > 1) parts.push(`database rows ${candidates.map((row) => row.id).join(', ')}`)
    if (incomingCount > 1) parts.push(`${incomingCount} incoming units share "${acronym}"`)
    if (parts.length === 0) {
      parts.push(
        `occurrence identity does not identify one database row (candidates ${candidates.map((row) => row.id).join(', ')})`,
      )
    }
    return `ambiguous (courseId, acronym) match — ${parts.join('; ')}`
  }

  const claimedRowIds = new Set<number>()
  const courseUnits = dump.courseUnits.map((unit) => {
    const sigarraCandidates = (unitsBySigarra.get(unitKey(unit.courseId, unit.sigarraUcId)) ?? []).filter(
      (row) => !claimedRowIds.has(row.id),
    )
    if (sigarraCandidates.length > 1) {
      return {
        unit,
        action: {
          kind: 'skip',
          reason: `ambiguous (courseId, sigarraUcId) match — database rows ${sigarraCandidates.map((r) => r.id).join(', ')}`,
        } satisfies CourseUnitAction,
      }
    }

    let row = sigarraCandidates[0]
    if (!row) {
      const exactKey = naturalUnitKey(unit.courseId, unit.acronym)
      let naturalCandidates = (unitsByNatural.get(exactKey) ?? []).filter((row) => !claimedRowIds.has(row.id))
      let incomingCount = dumpIncomingByExactKey.get(exactKey) ?? 0
      if (naturalCandidates.length === 0 && unit.acronym.includes('.')) {
        // The pre-v4 scraper replaced dots with underscores when storing acronyms.
        const fallbackKey = naturalUnitKey(unit.courseId, unit.acronym.replaceAll('.', '_'))
        naturalCandidates = (unitsByNatural.get(fallbackKey) ?? []).filter((row) => !claimedRowIds.has(row.id))
        incomingCount = dumpIncomingByNormalizedKey.get(fallbackKey) ?? 0
      }

      if (naturalCandidates.length === 1 && incomingCount <= 1) {
        row = naturalCandidates[0]
      } else if (naturalCandidates.length > 0) {
        const currentUnitKey = unitKey(unit.courseId, unit.sigarraUcId)
        const ownedByCurrent = naturalCandidates.filter(
          (candidate) => legacyOwnerByRowId.get(candidate.id) === currentUnitKey,
        )
        if (ownedByCurrent.length === 1) {
          row = ownedByCurrent[0]
        } else {
          const unresolved = naturalCandidates.some((candidate) => {
            const owner = legacyOwnerByRowId.get(candidate.id)
            return owner === undefined || owner === 'ambiguous'
          })
          if (unresolved || ownedByCurrent.length > 1) {
            return {
              unit,
              action: {
                kind: 'skip',
                reason: naturalAmbiguityReason(naturalCandidates, incomingCount, unit.acronym),
              } satisfies CourseUnitAction,
            }
          }
          // Every remaining candidate is already identified as another incoming
          // unit's row: this unit creates its own row.
        }
      }
    }

    if (!row) return { unit, action: { kind: 'create' } as CourseUnitAction }

    claimedRowIds.add(row.id)
    const changed =
      row.acronym !== unit.acronym ||
      row.name !== unit.name ||
      row.courseUnitYear !== unit.courseUnitYear ||
      row.sigarraUcId !== unit.sigarraUcId
    const action: CourseUnitAction = changed ? { kind: 'update', rowId: row.id } : { kind: 'unchanged', rowId: row.id }
    return { unit, action }
  })

  const unitEntryByKey = new Map(
    courseUnits.map((entry) => [unitKey(entry.unit.courseId, entry.unit.sigarraUcId), entry]),
  )

  const dbOccurrenceByIdYear = new Map(db.occurrences.map((o) => [`${o.id}:${o.year}`, o]))
  const occurrences = dump.occurrences.map((occurrence) => {
    const unitEntry = unitEntryByKey.get(unitKey(occurrence.courseId, occurrence.sigarraUcId))
    if (!unitEntry) {
      return {
        occurrence,
        action: { kind: 'skip', reason: 'no course unit entry for this occurrence' } as OccurrenceAction,
      }
    }
    if (unitEntry.action.kind === 'skip') {
      return {
        occurrence,
        action: { kind: 'skip', reason: `course unit was skipped (${unitEntry.action.reason})` } as OccurrenceAction,
      }
    }
    const unitAction = unitEntry.action
    const key = unitKey(occurrence.courseId, occurrence.sigarraUcId)

    const existing = dbOccurrenceByIdYear.get(`${occurrence.id}:${occurrence.year}`)
    if (!existing) return { occurrence, action: { kind: 'create', unitKey: key } as OccurrenceAction }

    // A unit that the plan creates gets a fresh autoincrement id, so an
    // existing occurrence's courseUnitId necessarily changes; for a matched
    // unit compare against the matched row id.
    const courseUnitChanges = unitAction.kind === 'create' || existing.courseUnitId !== unitAction.rowId
    // `hash` is deliberately excluded: the v5 dump always carries '' (no
    // producer exists), so comparing it would flag — and writing it (see
    // `applyPlan`) would wipe — any real hash a future schedule sync stores.
    // `semester` is included: the dump is now its authoritative source, and a
    // unit taught in both semesters has one occurrence per semester.
    const changed =
      courseUnitChanges ||
      existing.courseId !== occurrence.courseId ||
      existing.semester !== occurrence.semester ||
      existing.ects !== occurrence.ects ||
      existing.url !== occurrence.url
    const action: OccurrenceAction = changed ? { kind: 'update', unitKey: key } : { kind: 'unchanged' }
    return { occurrence, action }
  })

  const dumpCourseIds = new Set(dump.courses.map((course) => course.id))
  const dumpUnitKeys = new Set(dump.courseUnits.map((unit) => unitKey(unit.courseId, unit.sigarraUcId)))
  const stale = {
    courses: db.courses.filter((course) => !dumpCourseIds.has(course.id)).length,
    courseUnits: db.courseUnits.filter(
      (row) => row.sigarraUcId !== null && !dumpUnitKeys.has(unitKey(row.courseId, row.sigarraUcId)),
    ).length,
  }

  return {
    faculties,
    courses,
    facultyCourseCreates,
    facultyCourseLinksAlreadyPresent,
    courseUnits,
    occurrences,
    stale,
  }
}

/** Derive the printed summary from a plan — the dry run and the real run report the same numbers. */
export function summarizePlan(plan: CatalogPlan): CatalogPlanSummary {
  const count = <T extends { action: { kind: string } }>(entries: T[], kind: string): number =>
    entries.filter((entry) => entry.action.kind === kind).length

  return {
    faculties: {
      created: count(plan.faculties, 'create'),
      updated: count(plan.faculties, 'update'),
      unchanged: count(plan.faculties, 'unchanged'),
    },
    courses: {
      created: count(plan.courses, 'create'),
      updated: count(plan.courses, 'update'),
      unchanged: count(plan.courses, 'unchanged'),
    },
    facultyCourseLinks: {
      created: plan.facultyCourseCreates.length,
      alreadyPresent: plan.facultyCourseLinksAlreadyPresent,
    },
    courseUnits: {
      created: count(plan.courseUnits, 'create'),
      updated: count(plan.courseUnits, 'update'),
      unchanged: count(plan.courseUnits, 'unchanged'),
      skipped: count(plan.courseUnits, 'skip'),
    },
    occurrences: {
      created: count(plan.occurrences, 'create'),
      updated: count(plan.occurrences, 'update'),
      unchanged: count(plan.occurrences, 'unchanged'),
      skipped: count(plan.occurrences, 'skip'),
    },
    stale: plan.stale,
  }
}

// --- the write layer ----------------------------------------------------------

/**
 * The transaction surface `applyPlan` uses, and nothing else. Hand-written
 * and structural on purpose: the entry passes the real Prisma transaction,
 * which satisfies this shape, and the unit tests pass a tiny fake that
 * records every call — neither needs a live database.
 */
export type IngestTx = {
  orm: {
    public: {
      Faculty: {
        create(data: { acronym: string; name: string | null }): PromiseLike<unknown>
        where(filter: { acronym: string }): { update(data: { name: string | null }): PromiseLike<unknown> }
      }
      Course: {
        create(data: {
          id: number
          acronym: string
          name: string
          courseType: CourseType
          year: number
          url: string
        }): PromiseLike<unknown>
        where(filter: { id: number }): {
          update(data: {
            acronym: string
            name: string
            courseType: CourseType
            year: number
            url: string
          }): PromiseLike<unknown>
        }
      }
      FacultyCourse: {
        createAll(data: Array<{ facultyId: string; courseId: number }>): PromiseLike<unknown>
      }
      CourseUnit: {
        where(filter: { id: number }): {
          update(data: {
            acronym: string
            name: string
            courseUnitYear: number
            sigarraUcId: number
          }): PromiseLike<unknown>
        }
        createAll(
          data: Array<{
            courseId: number
            acronym: string
            name: string
            courseUnitYear: number
            sigarraUcId: number
          }>,
        ): PromiseLike<Array<{ id: number; courseId: number; sigarraUcId: number | null }>>
      }
      Occurrence: {
        create(data: {
          id: number
          year: number
          courseUnitId: number
          courseId: number
          semester: number
          ects: number
          url: string
        }): PromiseLike<unknown>
        where(filter: { id: number; year: number }): {
          update(data: {
            courseUnitId?: number
            courseId?: number
            semester?: number
            ects?: number
            url?: string
          }): PromiseLike<unknown>
        }
      }
    }
  }
}

/**
 * Replay a plan inside one transaction. Order matters: faculties and courses
 * first (links and units reference them), course units before occurrences
 * (occurrences re-point at them). Skipped and unchanged entries are ignored
 * — the plan already decided they must not be written.
 */
export async function applyPlan(tx: IngestTx, plan: CatalogPlan): Promise<void> {
  for (const { faculty, action } of plan.faculties) {
    if (action.kind === 'create') {
      await tx.orm.public.Faculty.create({ acronym: faculty.acronym, name: faculty.name })
    } else if (action.kind === 'update') {
      await tx.orm.public.Faculty.where({ acronym: faculty.acronym }).update({ name: faculty.name })
    }
  }

  for (const { course, action } of plan.courses) {
    if (action.kind === 'create') {
      await tx.orm.public.Course.create({
        id: course.id,
        acronym: course.acronym,
        name: course.name,
        courseType: course.courseType,
        year: course.year,
        url: course.url,
      })
    } else if (action.kind === 'update') {
      await tx.orm.public.Course.where({ id: course.id }).update({
        acronym: course.acronym,
        name: course.name,
        courseType: course.courseType,
        year: course.year,
        url: course.url,
      })
    }
  }

  if (plan.facultyCourseCreates.length > 0) {
    await tx.orm.public.FacultyCourse.createAll(plan.facultyCourseCreates)
  }

  for (const { unit, action } of plan.courseUnits) {
    if (action.kind !== 'update') continue
    await tx.orm.public.CourseUnit.where({ id: action.rowId }).update({
      acronym: unit.acronym,
      name: unit.name,
      courseUnitYear: unit.courseUnitYear,
      sigarraUcId: unit.sigarraUcId,
    })
  }

  const creates = plan.courseUnits.filter(({ action }) => action.kind === 'create')
  const createdUnits =
    creates.length > 0
      ? await tx.orm.public.CourseUnit.createAll(
          creates.map(({ unit }) => ({
            courseId: unit.courseId,
            acronym: unit.acronym,
            name: unit.name,
            courseUnitYear: unit.courseUnitYear,
            sigarraUcId: unit.sigarraUcId,
          })),
        )
      : []

  // Resolve every dump unit to its Postgres row id: matched rows are known
  // here, created rows come back from createAll (keyed by content, not by
  // result order — INSERT ... RETURNING ordering is not contractual).
  const unitIdByKey = new Map<string, number>()
  for (const { unit, action } of plan.courseUnits) {
    if (action.kind === 'update' || action.kind === 'unchanged') {
      unitIdByKey.set(unitKey(unit.courseId, unit.sigarraUcId), action.rowId)
    }
  }
  for (const row of createdUnits) {
    // The plan only creates units with a sigarra id; the guard convinces the
    // compiler of what the insert just proved.
    if (row.sigarraUcId === null) {
      throw new Error(`Created course unit ${row.id} lost its sigarra id — plan is inconsistent`)
    }
    unitIdByKey.set(unitKey(row.courseId, row.sigarraUcId), row.id)
  }

  // Existing occurrences that will be updated must leave their current unique
  // key before any create/update claims a semester slot. A v5 dump can move
  // an occurrence to another semester while a new (or other) occurrence takes
  // its old (courseUnitId, year, courseId, semester) key, including a swap
  // cycle. Parking every updated row on a unique negative semester vacates
  // those keys inside the transaction without deleting rows or touching hash.
  let parkedSemester = 0
  for (const { occurrence, action } of plan.occurrences) {
    if (action.kind !== 'update') continue
    parkedSemester++
    await tx.orm.public.Occurrence.where({ id: occurrence.id, year: occurrence.year }).update({
      semester: -parkedSemester,
    })
  }

  for (const { occurrence, action } of plan.occurrences) {
    if (action.kind !== 'create' && action.kind !== 'update') continue
    const courseUnitId = unitIdByKey.get(action.unitKey)
    if (courseUnitId === undefined) {
      throw new Error(
        `No Postgres CourseUnit for occurrence ${occurrence.id}/${occurrence.year} — plan is inconsistent`,
      )
    }
    // `hash` is never written: the dump always carries '' and the column's
    // default covers new rows, so a real hash stored by a future schedule
    // sync survives the ingest (the planner ignores it too).
    const values = {
      courseUnitId,
      courseId: occurrence.courseId,
      semester: occurrence.semester,
      ects: occurrence.ects,
      url: occurrence.url,
    }
    if (action.kind === 'create') {
      await tx.orm.public.Occurrence.create({ id: occurrence.id, year: occurrence.year, ...values })
    } else {
      await tx.orm.public.Occurrence.where({ id: occurrence.id, year: occurrence.year }).update(values)
    }
  }
}

// --- dump reading -------------------------------------------------------------

const FACULTY_DDL = `
  CREATE TABLE faculty (
    acronym varchar(10) PRIMARY KEY,
    name text
  )
`
const COURSE_DDL = `
  CREATE TABLE course (
    id INTEGER PRIMARY KEY,
    acronym varchar(10) NOT NULL,
    name varchar(200) NOT NULL,
    course_type varchar(2) NOT NULL,
    year int NOT NULL,
    url varchar(2000) NOT NULL
  )
`
const FACULTY_COURSE_DDL = `
  CREATE TABLE faculty_course (
    faculty_id varchar(10) NOT NULL,
    course_id int NOT NULL,
    PRIMARY KEY (faculty_id, course_id)
  )
`
const COURSE_UNIT_DDL = `
  CREATE TABLE course_unit (
    course_id int NOT NULL,
    sigarra_uc_id int NOT NULL,
    acronym varchar(16) NOT NULL,
    name varchar(200) NOT NULL,
    course_unit_year smallint NOT NULL,
    PRIMARY KEY (course_id, sigarra_uc_id)
  )
`
const OCCURRENCE_DDL = `
  CREATE TABLE occurrence (
    id int NOT NULL,
    year int NOT NULL,
    course_id int NOT NULL,
    sigarra_uc_id int NOT NULL,
    semester smallint NOT NULL,
    ects float NOT NULL,
    url varchar(2000) NOT NULL,
    hash varchar(64) NOT NULL DEFAULT '',
    PRIMARY KEY (id, year)
  )
`
const META_DDL = `
  CREATE TABLE meta (
    key text PRIMARY KEY,
    value text NOT NULL
  )
`

export type V5DumpData = {
  faculties?: Array<{ acronym: string; name: string | null }>
  courses?: Array<{ id: number; acronym: string; name: string; courseType: string; year: number; url: string }>
  facultyCourses?: Array<{ facultyId: string; courseId: number }>
  courseUnits?: Array<{
    courseId: number
    sigarraUcId: number
    acronym: string
    name: string
    courseUnitYear: number | string
  }>
  occurrences?: Array<{
    id: number
    year: number
    courseId: number
    sigarraUcId: number
    semester: number
    ects: number | string | null
    url: string
    hash?: string
  }>
  meta?: Record<string, string>
  /** Swap a table's DDL — only for tests that need rule-violating rows the v5 PK/NOT NULL would forbid. */
  ddlOverrides?: { courseUnit?: string; occurrence?: string }
}

/**
 * Build a v5-shaped SQLite dump on disk — the scraper's contract in testable
 * form. Used by the unit tests and by nothing in production.
 */
export function writeV5Dump(path: string, data: V5DumpData): void {
  const sqlite = new Database(path)
  try {
    sqlite.exec('PRAGMA foreign_keys = OFF')
    sqlite.exec(FACULTY_DDL)
    sqlite.exec(COURSE_DDL)
    sqlite.exec(FACULTY_COURSE_DDL)
    sqlite.exec(data.ddlOverrides?.courseUnit ?? COURSE_UNIT_DDL)
    sqlite.exec(data.ddlOverrides?.occurrence ?? OCCURRENCE_DDL)
    sqlite.exec(META_DDL)

    for (const faculty of data.faculties ?? []) {
      sqlite.run('INSERT INTO faculty (acronym, name) VALUES (?, ?)', [faculty.acronym, faculty.name])
    }
    for (const course of data.courses ?? []) {
      sqlite.run('INSERT INTO course (id, acronym, name, course_type, year, url) VALUES (?, ?, ?, ?, ?, ?)', [
        course.id,
        course.acronym,
        course.name,
        course.courseType,
        course.year,
        course.url,
      ])
    }
    for (const link of data.facultyCourses ?? []) {
      sqlite.run('INSERT INTO faculty_course (faculty_id, course_id) VALUES (?, ?)', [link.facultyId, link.courseId])
    }
    for (const unit of data.courseUnits ?? []) {
      sqlite.run(
        'INSERT INTO course_unit (course_id, sigarra_uc_id, acronym, name, course_unit_year) VALUES (?, ?, ?, ?, ?)',
        [unit.courseId, unit.sigarraUcId, unit.acronym, unit.name, unit.courseUnitYear],
      )
    }
    for (const occurrence of data.occurrences ?? []) {
      sqlite.run(
        'INSERT INTO occurrence (id, year, course_id, sigarra_uc_id, semester, ects, url, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          occurrence.id,
          occurrence.year,
          occurrence.courseId,
          occurrence.sigarraUcId,
          occurrence.semester,
          occurrence.ects,
          occurrence.url,
          occurrence.hash ?? '',
        ],
      )
    }
    for (const [key, value] of Object.entries(data.meta ?? {})) {
      sqlite.run('INSERT INTO meta (key, value) VALUES (?, ?)', [key, value])
    }
  } finally {
    sqlite.close()
  }
}

/**
 * Read the scraper's v5 dump. Returns the raw rows (validation's input) plus
 * `scrape_year` for logging — the meta table is never ingested. Reading is
 * the only thing this module does to the file; the database is opened
 * readonly.
 */
export function readDump(path: string): { raw: RawDump; scrapeYear: string | null } {
  if (!existsSync(path)) {
    throw new Error(
      `Catalog dump not found at ${path}. Run the scraper, copy its database.db to the repo root, ` +
        'or point --source at the file.',
    )
  }

  const sqlite = new Database(path, { readonly: true })
  try {
    const faculties = sqlite.query<RawFaculty, []>('SELECT acronym, name FROM faculty ORDER BY acronym').all()
    const courses = sqlite
      .query<RawCourse, []>(`SELECT id, acronym, name, course_type AS courseType, year, url FROM course ORDER BY id`)
      .all()
    const facultyCourses = sqlite
      .query<RawFacultyCourse, []>(
        'SELECT faculty_id AS facultyId, course_id AS courseId FROM faculty_course ORDER BY faculty_id, course_id',
      )
      .all()
    const courseUnits = sqlite
      .query<RawCourseUnit, []>(
        `SELECT course_id AS courseId, sigarra_uc_id AS sigarraUcId, acronym, name,
                course_unit_year AS courseUnitYear
           FROM course_unit
          ORDER BY course_id, sigarra_uc_id`,
      )
      .all()
    const occurrences = sqlite
      .query<RawOccurrence, []>(
        `SELECT id, year, course_id AS courseId, sigarra_uc_id AS sigarraUcId, semester, ects, url, hash
           FROM occurrence
          ORDER BY id, year`,
      )
      .all()
    const meta = sqlite.query<{ key: string; value: string }, []>('SELECT key, value FROM meta').all()
    const scrapeYear = meta.find((row) => row.key === 'scrape_year')?.value ?? null

    return {
      raw: { faculties, courses, facultyCourses, courseUnits, occurrences },
      scrapeYear,
    }
  } catch (error) {
    throw new Error(
      `Failed to read ${path} as a v5 catalog dump (is it the scraper's new database.db?): ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  } finally {
    sqlite.close()
  }
}
