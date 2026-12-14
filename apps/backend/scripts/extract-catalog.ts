// Extract a small, FEUP-scoped slice of the scraper's v5 catalog into a
// committed fixture the seeder can read without depending on the raw SQLite
// dump.
//
// Source of truth: `database.db` at the repo root (the scraper's v5 SQLite
// output — the same file `bun run catalog:ingest` consumes for real
// databases). Only the catalog lives there — no users, classes, schedules,
// or exchanges. The scraper owns normalization since v4 (text is trimmed at
// source, ects is REAL, course_unit_year is an int in 1..6, course_type is
// Sigarra's pv_tipo_cur_sigla), and v5 moved `semester` onto the occurrence,
// so this reader does no trimming or parsing — only cheap sanity asserts that
// fail loudly instead of shipping a broken fixture.
//
// Scope: FEUP's three software-engineering courses, matching the app's target:
//   - L.EIC  (22841) Licenciatura em Engenharia Informática e Computação
//   - M.EIC  (22862) Mestrado  em Engenharia Informática e Computação
//   - MESW   (10861) Mestrado  em Engenharia de Software
//
// The v5 dump separates the abstract subject (course_unit, keyed by
// Sigarra's stable pv_ucurr_id per course) from its yearly occurrences, and
// so does the fixture: one courseUnit entry per (course, sigarra uc) —
// `sigarraUcId` rides along — and one occurrence per (pv_ocorrencia_id,
// year, semester) referencing its unit. A unit taught in both semesters has
// two occurrences in the same academic year. Still one CourseUnit per course:
// a subject shared by two courses appears twice, once per course. Collapsing
// those into a single row is a recorded follow-up, not a fixture decision.
//
// Run: bun scripts/extract-catalog.ts

import { Database } from 'bun:sqlite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DB_PATH = resolve(HERE, '../../../database.db')
const OUT_PATH = resolve(HERE, '../src/scripts/fixtures/feup-leic-meic-mesw.json')

const FACULTY = 'feup'
const COURSE_IDS = [22841, 22862, 10861] as const

// A course shared by several faculties (L.EIC is offered by both FEUP and FCUP)
// carries the URL of whichever faculty context the crawl resolved it under.
// The fixture is FEUP-scoped, so keep its course links on FEUP's view.
const facultyScopedUrl = (url: string) => url.replace(/^(https:\/\/sigarra\.up\.pt\/)[^/]+(\/pt\/)/, `$1${FACULTY}$2`)

type FacultyRow = { acronym: string; name: string | null }
type CourseRow = {
  id: number
  acronym: string
  name: string
  course_type: string
  year: number
  url: string
}
type UnitRow = {
  course_id: number
  sigarra_uc_id: number
  acronym: string
  name: string
  course_unit_year: number
}
type OccurrenceRow = {
  id: number
  year: number
  course_id: number
  sigarra_uc_id: number
  semester: number
  ects: number
  url: string
  hash: string
}

const sqlite = new Database(DB_PATH, { readonly: true })

const faculty = sqlite.query<FacultyRow, [string]>('SELECT acronym, name FROM faculty WHERE acronym = ?').get(FACULTY)
if (!faculty) throw new Error(`Faculty ${FACULTY} not found in ${DB_PATH}`)

const placeholders = COURSE_IDS.map(() => '?').join(', ')
const courses = sqlite
  .query<CourseRow, number[]>(
    `SELECT id, acronym, name, course_type, year, url
       FROM course
      WHERE id IN (${placeholders})
      ORDER BY id`,
  )
  .all(...COURSE_IDS)

// Cheap sanity assert: a scope course missing from the dump would silently
// shrink the fixture (and the demo data), so refuse to write it.
if (courses.length !== COURSE_IDS.length) {
  const found = courses.map((c) => c.id).join(', ')
  throw new Error(`Expected courses ${COURSE_IDS.join(', ')} in ${DB_PATH}, found only: ${found}`)
}

const units = sqlite
  .query<UnitRow, number[]>(
    `SELECT course_id, sigarra_uc_id, acronym, name, course_unit_year
       FROM course_unit
      WHERE course_id IN (${placeholders})
      ORDER BY course_id, sigarra_uc_id`,
  )
  .all(...COURSE_IDS)

const occurrences = sqlite
  .query<OccurrenceRow, number[]>(
    `SELECT id, year, course_id, sigarra_uc_id, semester, ects, url, hash
       FROM occurrence
      WHERE course_id IN (${placeholders})
      ORDER BY course_id, id, year`,
  )
  .all(...COURSE_IDS)

sqlite.close()

// `course_unit_year` is Sigarra's curricular year in the course plan (1..6).
// The picker groups its year tabs by this value, so refuse to emit a fixture
// with an out-of-range one rather than break the planner silently.
for (const unit of units) {
  if (!Number.isInteger(unit.course_unit_year) || unit.course_unit_year < 1 || unit.course_unit_year > 6) {
    throw new Error(
      `Course unit ${unit.acronym} (course ${unit.course_id}, sigarra uc ${unit.sigarra_uc_id}) ` +
        `has no valid curricular year (got ${unit.course_unit_year}).`,
    )
  }
}

// ects is REAL since v4; anything else means the dump is not what v5 promises.
const occurrenceIdByUnitSemester = new Map<string, number>()
for (const occurrence of occurrences) {
  if (typeof occurrence.ects !== 'number' || !Number.isFinite(occurrence.ects)) {
    throw new Error(`Occurrence ${occurrence.id}/${occurrence.year} has non-numeric ects (${occurrence.ects}).`)
  }
  if (occurrence.semester !== 1 && occurrence.semester !== 2) {
    throw new Error(`Occurrence ${occurrence.id}/${occurrence.year} has an invalid semester (${occurrence.semester}).`)
  }
  const unitSemesterKey = `${occurrence.course_id}:${occurrence.sigarra_uc_id}:${occurrence.year}:${occurrence.semester}`
  const previousId = occurrenceIdByUnitSemester.get(unitSemesterKey)
  if (previousId !== undefined) {
    throw new Error(
      `Occurrences ${previousId} and ${occurrence.id} share (course ${occurrence.course_id}, ` +
        `sigarra uc ${occurrence.sigarra_uc_id}, year ${occurrence.year}, semester ${occurrence.semester}).`,
    )
  }
  occurrenceIdByUnitSemester.set(unitSemesterKey, occurrence.id)
}

// One fixture CourseUnit per v5 course_unit row, keyed on the natural key.
// The key only has to be unique per entry; occurrences reference it verbatim.
const keyByUnit = new Map<string, string>()
const courseUnits = units.map((u) => {
  const key = `unit-${u.course_id}-${u.sigarra_uc_id}`
  keyByUnit.set(`${u.course_id}:${u.sigarra_uc_id}`, key)
  return {
    key,
    courseId: u.course_id,
    acronym: u.acronym,
    name: u.name,
    courseUnitYear: u.course_unit_year,
    sigarraUcId: u.sigarra_uc_id,
  }
})

const fixtureOccurrences = occurrences.map((o) => {
  const courseUnitKey = keyByUnit.get(`${o.course_id}:${o.sigarra_uc_id}`)
  if (courseUnitKey === undefined) {
    // The v5 dump's FK promises this cannot happen — hold it to the promise.
    throw new Error(
      `Occurrence ${o.id}/${o.year} has no course_unit row for (course ${o.course_id}, uc ${o.sigarra_uc_id}).`,
    )
  }
  return {
    id: o.id,
    courseUnitKey,
    courseId: o.course_id,
    year: o.year,
    semester: o.semester,
    ects: o.ects,
    url: o.url,
    hash: o.hash,
  }
})

const fixture = {
  source: 'database.db',
  faculty: {
    acronym: faculty.acronym,
    name: faculty.name ?? faculty.acronym,
  },
  courses: courses.map((c) => ({
    id: c.id,
    acronym: c.acronym,
    name: c.name,
    courseType: c.course_type,
    year: c.year,
    url: facultyScopedUrl(c.url),
  })),
  courseUnits,
  occurrences: fixtureOccurrences,
}

mkdirSync(dirname(OUT_PATH), { recursive: true })
writeFileSync(OUT_PATH, `${JSON.stringify(fixture, null, 2)}\n`)

console.log(
  `Wrote ${OUT_PATH}\n` +
    `  faculty: ${fixture.faculty.acronym}\n` +
    `  courses: ${fixture.courses.length}\n` +
    `  courseUnits: ${fixture.courseUnits.length}\n` +
    `  occurrences: ${fixture.occurrences.length}`,
)
