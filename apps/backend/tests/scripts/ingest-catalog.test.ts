import { afterEach, describe, expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  applyPlan,
  planCatalog,
  readDump,
  summarizePlan,
  unitKey,
  validateDump,
  writeV5Dump,
  type DbState,
  type Dump,
  type IngestTx,
  type V5DumpData,
} from '@/scripts/ingest-catalog-core'

// --- shared fixture ----------------------------------------------------------

const FACULTY = { acronym: 'feup', name: 'Faculdade de Engenharia' }
const COURSE_L = {
  id: 22841,
  acronym: 'L.EIC',
  name: 'Licenciatura em Engenharia Informática e Computação',
  courseType: 'L',
  year: 2026,
  url: 'https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_ano_lectivo=2026&pv_curso_id=22841',
}
const COURSE_M = {
  id: 22862,
  acronym: 'M.EIC',
  name: 'Mestrado em Engenharia Informática e Computação',
  courseType: 'M',
  year: 2026,
  url: 'https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_ano_lectivo=2026&pv_curso_id=22862',
}
const UNIT_BD = {
  courseId: 22841,
  sigarraUcId: 12345,
  acronym: 'BD',
  name: 'Bases de Dados',
  courseUnitYear: 2,
}
const UNIT_IPC = {
  courseId: 22841,
  sigarraUcId: 12346,
  acronym: 'IPC',
  name: 'Interação Pessoa Computador',
  courseUnitYear: 3,
}
const OCC_BD = {
  id: 586990,
  year: 2026,
  courseId: 22841,
  sigarraUcId: 12345,
  semester: 1,
  ects: 6,
  url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=586990',
}
const OCC_BD_PREVIOUS_YEAR = { ...OCC_BD, year: 2025 }
const OCC_IPC = {
  id: 587000,
  year: 2026,
  courseId: 22841,
  sigarraUcId: 12346,
  semester: 2,
  ects: 4.5,
  url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587000',
}

const VALID_DUMP: V5DumpData = {
  faculties: [FACULTY],
  courses: [COURSE_L, COURSE_M],
  facultyCourses: [
    { facultyId: 'feup', courseId: 22841 },
    { facultyId: 'feup', courseId: 22862 },
  ],
  courseUnits: [UNIT_BD, UNIT_IPC],
  occurrences: [OCC_BD, OCC_BD_PREVIOUS_YEAR, OCC_IPC],
  meta: { scrape_year: '2026', scraped_at: '2026-12-11T12:00:00Z', schema_version: '5' },
}

const EMPTY_DB: DbState = { faculties: [], courses: [], facultyCourses: [], courseUnits: [], occurrences: [] }

/** The Postgres state an ingest of `dump` would leave behind (unit ids assigned in dump order). */
function dbStateAfterIngest(dump: Dump): DbState {
  const unitIds = new Map(dump.courseUnits.map((unit, index) => [unitKey(unit.courseId, unit.sigarraUcId), index + 1]))

  return {
    faculties: dump.faculties,
    courses: dump.courses,
    facultyCourses: dump.facultyCourses,
    courseUnits: dump.courseUnits.map((unit, index) => ({ id: index + 1, ...unit })),
    occurrences: dump.occurrences.map((occurrence) => ({
      id: occurrence.id,
      year: occurrence.year,
      courseUnitId: unitIds.get(unitKey(occurrence.courseId, occurrence.sigarraUcId)) ?? 0,
      courseId: occurrence.courseId,
      semester: occurrence.semester,
      ects: occurrence.ects,
      url: occurrence.url,
      hash: occurrence.hash,
    })),
  }
}

// --- temp files ---------------------------------------------------------------

const tempPaths: string[] = []

function tempDump(data: V5DumpData): string {
  const dir = mkdtempSync(join(tmpdir(), 'tts-catalog-ingest-'))
  const path = join(dir, 'database.db')
  writeV5Dump(path, data)
  tempPaths.push(dir)
  return path
}

/** A v5 dump whose tables are dropped, to simulate the pre-v4 database.db shape. */
function tempDumpWithout(path: string, table: string): string {
  const sqlite = new Database(path)
  sqlite.exec(`DROP TABLE ${table}`)
  sqlite.close()
  return path
}

afterEach(() => {
  for (const dir of tempPaths) rmSync(dir, { recursive: true, force: true })
  tempPaths.length = 0
})

function loadDump(path: string): Dump {
  const { raw } = readDump(path)
  const { problems, dump } = validateDump(raw)
  expect(problems).toEqual([])
  if (dump === null) throw new Error('expected a valid dump')
  return dump
}

type OccurrenceRow = DbState['occurrences'][number]

/**
 * A fake tx for occurrence-only plans that enforces the real unique key
 * (courseUnitId, year, courseId, semester) on every create and update.
 */
function occurrenceConstraintTx(initial: DbState['occurrences']): {
  tx: IngestTx
  rows: Map<string, OccurrenceRow>
} {
  const rows = new Map(initial.map((row) => [`${row.id}:${row.year}`, { ...row }]))
  const keyOf = (row: OccurrenceRow) => `${row.courseUnitId}:${row.year}:${row.courseId}:${row.semester}`
  const assertUnique = (candidate: OccurrenceRow) => {
    for (const [key, row] of rows) {
      if (key === `${candidate.id}:${candidate.year}`) continue
      if (keyOf(row) === keyOf(candidate)) {
        throw new Error(`unique violation for ${keyOf(candidate)} (rows ${key} and ${candidate.id}:${candidate.year})`)
      }
    }
  }
  const unexpected = (name: string): never => {
    throw new Error(`unexpected ${name} write`)
  }
  const tx: IngestTx = {
    orm: {
      public: {
        Faculty: {
          create: () => unexpected('Faculty.create'),
          where: () => ({ update: () => unexpected('Faculty.update') }),
        },
        Course: {
          create: () => unexpected('Course.create'),
          where: () => ({ update: () => unexpected('Course.update') }),
        },
        FacultyCourse: {
          createAll: () => unexpected('FacultyCourse.createAll'),
        },
        CourseUnit: {
          where: () => ({ update: () => unexpected('CourseUnit.update') }),
          createAll: () => unexpected('CourseUnit.createAll'),
        },
        Occurrence: {
          create: async (data) => {
            const row: OccurrenceRow = { ...data, hash: '' }
            assertUnique(row)
            rows.set(`${row.id}:${row.year}`, row)
            return null
          },
          where: (filter) => ({
            update: async (data) => {
              const key = `${filter.id}:${filter.year}`
              const existing = rows.get(key)
              if (!existing) throw new Error(`missing occurrence ${key}`)
              const next: OccurrenceRow = { ...existing, ...data }
              assertUnique(next)
              rows.set(key, next)
              return null
            },
          }),
        },
      },
    },
  }
  return { tx, rows }
}

// --- tests --------------------------------------------------------------------

describe('catalog ingest', () => {
  // -- reading ---------------------------------------------------------------

  it('reads the six v5 tables and reports the scrape year', () => {
    const { raw, scrapeYear } = readDump(tempDump(VALID_DUMP))

    expect(scrapeYear).toBe('2026')
    expect(raw.faculties).toEqual([FACULTY])
    expect(raw.courses).toHaveLength(2)
    expect(raw.courseUnits).toEqual([UNIT_BD, UNIT_IPC])
    expect(raw.occurrences).toHaveLength(3)
  })

  it('reports a missing dump file with the copy-the-scraper hint', () => {
    expect(() => readDump(join(tmpdir(), 'tts-no-such-dump.db'))).toThrow('Catalog dump not found')
  })

  it('refuses a pre-v4 dump shape with a wrapped error', () => {
    const path = tempDump(VALID_DUMP)
    tempDumpWithout(path, 'occurrence')

    expect(() => readDump(path)).toThrow('Failed to read')
  })

  // -- validation ------------------------------------------------------------

  it('narrows a well-formed dump and reports no problems', () => {
    const { problems, dump } = validateDump(readDump(tempDump(VALID_DUMP)).raw)

    expect(problems).toEqual([])
    expect(dump?.courses[0].courseType).toBe('L')
    expect(dump?.courseUnits[0].courseUnitYear).toBe(2)
    expect(dump?.occurrences.find((o) => o.id === 587000)?.ects).toBe(4.5)
  })

  it('rejects a faculty_course row referencing an unknown faculty', () => {
    const { problems, dump } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, facultyCourses: [{ facultyId: 'flup', courseId: 22841 }] })).raw,
    )

    expect(dump).toBeNull()
    expect(problems).toEqual([
      'faculty_course (faculty "flup", course 22841): faculty is not in the dump\'s faculty table',
    ])
  })

  it('rejects a faculty_course row referencing an unknown course', () => {
    const { problems } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, facultyCourses: [{ facultyId: 'feup', courseId: 999 }] })).raw,
    )

    expect(problems[0]).toContain("course 999): course is not in the dump's course table")
  })

  it('rejects a course_unit row referencing an unknown course', () => {
    const { problems } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, courseUnits: [{ ...UNIT_BD, courseId: 999 }] })).raw,
    )

    expect(problems.some((p) => p.includes('course_unit (course 999') && p.includes('course is not in the dump'))).toBe(
      true,
    )
  })

  it('rejects a curricular year outside 1..6', () => {
    const { problems } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, courseUnits: [{ ...UNIT_BD, courseUnitYear: 0 }] })).raw,
    )

    expect(problems[0]).toBe(
      'course_unit (course 22841, sigarra uc 12345, "BD"): course_unit_year must be an integer in 1..6, got 0',
    )
  })

  it('rejects a course_type outside the Sigarra degree-cycle vocabulary', () => {
    const { problems } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, courses: [COURSE_M, { ...COURSE_L, courseType: 'B' }] })).raw,
    )

    expect(problems).toEqual(['course 22841 (L.EIC): course_type "B" is not one of L, MI, M, D'])
  })

  it('rejects non-numeric ects — the pre-v4 comma-decimal wart', () => {
    const { problems } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, occurrences: [{ ...OCC_BD, ects: '4,5' }] })).raw,
    )

    expect(problems).toEqual(['occurrence 586990/2026 (course 22841): ects must be a number, got "4,5"'])
  })

  it('rejects null ects', () => {
    const NO_ECTS_NOT_NULL = `
      CREATE TABLE occurrence (
        id int NOT NULL,
        year int NOT NULL,
        course_id int NOT NULL,
        sigarra_uc_id int NOT NULL,
        semester smallint NOT NULL,
        ects float,
        url varchar(2000) NOT NULL,
        hash varchar(64) NOT NULL DEFAULT '',
        PRIMARY KEY (id, year)
      )
    `
    const { problems } = validateDump(
      readDump(
        tempDump({
          ...VALID_DUMP,
          occurrences: [{ ...OCC_BD, ects: null }],
          ddlOverrides: { occurrence: NO_ECTS_NOT_NULL },
        }),
      ).raw,
    )

    expect(problems).toEqual(['occurrence 586990/2026 (course 22841): ects must be a number, got null'])
  })

  it('rejects duplicate (course_id, sigarra_uc_id) course_unit rows', () => {
    const NO_UNIT_PK = `
      CREATE TABLE course_unit (
        course_id int NOT NULL,
        sigarra_uc_id int NOT NULL,
        acronym varchar(16) NOT NULL,
        name varchar(200) NOT NULL,
        course_unit_year smallint NOT NULL
      )
    `
    const { problems } = validateDump(
      readDump(
        tempDump({
          ...VALID_DUMP,
          courseUnits: [UNIT_BD, UNIT_IPC, { ...UNIT_BD, name: 'Bases de Dados (again)' }],
          ddlOverrides: { courseUnit: NO_UNIT_PK },
        }),
      ).raw,
    )

    expect(problems).toEqual([
      'course_unit (course 22841, sigarra uc 12345, "BD"): duplicate rows for (course_id, sigarra_uc_id)',
    ])
  })

  it('rejects an occurrence without a matching course_unit row', () => {
    const { problems } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, occurrences: [{ ...OCC_BD, sigarraUcId: 88888 }] })).raw,
    )

    expect(problems).toEqual([
      'occurrence 586990/2026 (course 22841): no course_unit row for (course_id 22841, sigarra_uc_id 88888)',
    ])
  })

  it('rejects an occurrence (id, year) duplicated across courses', () => {
    const NO_OCCURRENCE_PK = `
      CREATE TABLE occurrence (
        id int NOT NULL,
        year int NOT NULL,
        course_id int NOT NULL,
        sigarra_uc_id int NOT NULL,
        semester smallint NOT NULL,
        ects float NOT NULL,
        url varchar(2000) NOT NULL,
        hash varchar(64) NOT NULL DEFAULT ''
      )
    `
    const { problems } = validateDump(
      readDump(
        tempDump({
          ...VALID_DUMP,
          courseUnits: [UNIT_BD, UNIT_IPC, { ...UNIT_BD, courseId: 22862 }],
          occurrences: [OCC_BD, { ...OCC_BD, courseId: 22862 }],
          ddlOverrides: { occurrence: NO_OCCURRENCE_PK },
        }),
      ).raw,
    )

    expect(problems).toEqual(['occurrence 586990:2026: duplicate rows for (id, year) (courses 22841, 22862)'])
  })

  it('accepts two occurrences for one unit/year with different semesters', () => {
    // Sigarra opens a second occurrence for a unit taught in both semesters.
    // Uniqueness is per (unit, course, year, semester), so both are legal as
    // long as their (id, year) keys differ.
    const { problems, dump } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, occurrences: [OCC_BD, { ...OCC_BD, id: 587500, semester: 2 }] })).raw,
    )

    expect(problems).toEqual([])
    expect(dump?.occurrences.map((occurrence) => occurrence.semester)).toEqual([1, 2])
    if (!dump) throw new Error('expected a valid dump')

    const plan = planCatalog(EMPTY_DB, dump)
    expect(plan.occurrences.map(({ occurrence, action }) => [occurrence.id, occurrence.semester, action.kind])).toEqual(
      [
        [OCC_BD.id, 1, 'create'],
        [587500, 2, 'create'],
      ],
    )
  })

  it('rejects two occurrences for one unit/year/semester', () => {
    const { problems } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, occurrences: [OCC_BD, { ...OCC_BD, id: 587500, semester: 1 }] })).raw,
    )

    expect(problems).toEqual([
      'occurrence 22841:12345:2026:1: ids 586990, 587500 share one (course, sigarra_uc_id, year, semester); the contract allows one occurrence per semester',
    ])
  })

  it('rejects a semester outside 1 | 2', () => {
    const { problems, dump } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, occurrences: [{ ...OCC_BD, semester: 3 }] })).raw,
    )

    expect(dump).toBeNull()
    expect(problems).toEqual(['occurrence 586990/2026 (course 22841): semester must be 1 or 2, got 3'])
  })

  it('reports an invalid semester and non-numeric ects for the same occurrence together', () => {
    const { problems, dump } = validateDump(
      readDump(tempDump({ ...VALID_DUMP, occurrences: [{ ...OCC_BD, semester: 3, ects: '4,5' }] })).raw,
    )

    expect(dump).toBeNull()
    expect(problems).toEqual([
      'occurrence 586990/2026 (course 22841): semester must be 1 or 2, got 3',
      'occurrence 586990/2026 (course 22841): ects must be a number, got "4,5"',
    ])
  })

  it('rejects empty mandatory text fields', () => {
    const { problems } = validateDump(
      readDump(
        tempDump({
          ...VALID_DUMP,
          courses: [{ ...COURSE_L, acronym: '' }],
          occurrences: [{ ...OCC_BD, url: '' }],
        }),
      ).raw,
    )

    expect(problems).toContain('course 22841: acronym is empty')
    expect(problems).toContain('occurrence 586990/2026 (course 22841): url is empty')
  })

  it('collects every problem into one listing instead of failing on the first', () => {
    const { problems, dump } = validateDump(
      readDump(
        tempDump({
          ...VALID_DUMP,
          courses: [{ ...COURSE_L, courseType: 'B' }],
          facultyCourses: [{ facultyId: 'flup', courseId: 22841 }],
          // A third unit nothing references, so its year problem is the only
          // one it causes.
          courseUnits: [
            ...(VALID_DUMP.courseUnits ?? []),
            { ...UNIT_BD, sigarraUcId: 55555, acronym: 'XX', courseUnitYear: 9 },
          ],
        }),
      ).raw,
    )

    expect(dump).toBeNull()
    expect(problems).toEqual([
      'course 22841 (L.EIC): course_type "B" is not one of L, MI, M, D',
      'faculty_course (faculty "flup", course 22841): faculty is not in the dump\'s faculty table',
      'course_unit (course 22841, sigarra uc 55555, "XX"): course_unit_year must be an integer in 1..6, got 9',
    ])
  })

  // -- planning --------------------------------------------------------------

  it('plans a full create from an empty database', () => {
    const plan = planCatalog(EMPTY_DB, loadDump(tempDump(VALID_DUMP)))

    expect(summarizePlan(plan)).toEqual({
      faculties: { created: 1, updated: 0, unchanged: 0 },
      courses: { created: 2, updated: 0, unchanged: 0 },
      facultyCourseLinks: { created: 2, alreadyPresent: 0 },
      courseUnits: { created: 2, updated: 0, unchanged: 0, skipped: 0 },
      occurrences: { created: 3, updated: 0, unchanged: 0, skipped: 0 },
      stale: { courses: 0, courseUnits: 0 },
    })
    expect(plan.occurrences.every(({ action }) => action.kind === 'create')).toBe(true)
    expect(plan.occurrences.find(({ occurrence }) => occurrence.id === 586990)?.action).toEqual({
      kind: 'create',
      unitKey: '22841:12345',
    })
  })

  it('plans no writes for a database already in sync with the dump', () => {
    const dump = loadDump(tempDump(VALID_DUMP))
    const plan = planCatalog(dbStateAfterIngest(dump), dump)

    expect(summarizePlan(plan)).toEqual({
      faculties: { created: 0, updated: 0, unchanged: 1 },
      courses: { created: 0, updated: 0, unchanged: 2 },
      facultyCourseLinks: { created: 0, alreadyPresent: 2 },
      courseUnits: { created: 0, updated: 0, unchanged: 2, skipped: 0 },
      occurrences: { created: 0, updated: 0, unchanged: 3, skipped: 0 },
      stale: { courses: 0, courseUnits: 0 },
    })
  })

  it('matches by (courseId, sigarraUcId) even when the acronym drifted', () => {
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        {
          id: 7,
          courseId: 22841,
          acronym: 'B.D.',
          name: 'Bases de Dados',
          courseUnitYear: 1,
          sigarraUcId: 12345,
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(VALID_DUMP)))

    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 12345)?.action).toEqual({
      kind: 'update',
      rowId: 7,
    })
  })

  it('adopts a pre-v4 row through the (courseId, acronym) fallback and stamps the sigarra id', () => {
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        {
          id: 7,
          courseId: 22841,
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 1,
          sigarraUcId: null,
        },
      ],
      // The occurrence already points at the row the fallback adopts, so it
      // must come out untouched — adoption reuses the row, not a new one.
      occurrences: [
        { id: 586990, year: 2026, courseUnitId: 7, courseId: 22841, semester: 1, ects: 6, url: OCC_BD.url, hash: '' },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(VALID_DUMP)))

    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 12345)?.action).toEqual({
      kind: 'update',
      rowId: 7,
    })
    expect(
      plan.occurrences.find(({ occurrence }) => occurrence.id === 586990 && occurrence.year === 2026)?.action,
    ).toEqual({
      kind: 'unchanged',
    })
  })

  it('skips an ambiguous legacy-natural-key match instead of guessing, and skips its occurrences too', () => {
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        {
          id: 7,
          courseId: 22841,
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 1,
          sigarraUcId: null,
        },
        {
          id: 8,
          courseId: 22841,
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 2,
          sigarraUcId: null,
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(VALID_DUMP)))

    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 12345)?.action).toEqual({
      kind: 'skip',
      reason: 'ambiguous (courseId, acronym) match — database rows 7, 8',
    })
    expect(
      plan.occurrences.find(({ occurrence }) => occurrence.id === 586990 && occurrence.year === 2026)?.action,
    ).toEqual({
      kind: 'skip',
      reason: expect.stringContaining('course unit was skipped'),
    })
  })

  it('uses occurrence identity to resolve which incoming unit owns a legacy row', () => {
    const dumpData: V5DumpData = {
      ...VALID_DUMP,
      courseUnits: [
        UNIT_BD,
        UNIT_IPC,
        {
          courseId: 22841,
          sigarraUcId: 99999,
          acronym: 'BD',
          name: 'Bases de Dados (seminar)',
          courseUnitYear: 2,
        },
      ],
      occurrences: [...(VALID_DUMP.occurrences ?? []), { ...OCC_BD, id: 587100, sigarraUcId: 99999 }],
    }
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        {
          id: 7,
          courseId: 22841,
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 2,
          sigarraUcId: null,
        },
      ],
      // Occurrence 586990 already points at row 7 and belongs to unit 12345
      // in the dump, so unit 12345 owns the legacy row even though 99999
      // shares its acronym.
      occurrences: [
        { id: 586990, year: 2026, courseUnitId: 7, courseId: 22841, semester: 1, ects: 6, url: OCC_BD.url, hash: '' },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(dumpData)))

    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 12345)?.action).toEqual({
      kind: 'update',
      rowId: 7,
    })
    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 99999)?.action).toEqual({ kind: 'create' })
  })

  it('skips a legacy row when several incoming units share its acronym and occurrence identity cannot pick one', () => {
    const dumpData: V5DumpData = {
      ...VALID_DUMP,
      courseUnits: [
        UNIT_BD,
        UNIT_IPC,
        {
          courseId: 22841,
          sigarraUcId: 99999,
          acronym: 'BD',
          name: 'Bases de Dados (seminar)',
          courseUnitYear: 2,
        },
      ],
      occurrences: [...(VALID_DUMP.occurrences ?? []), { ...OCC_BD, id: 587100, sigarraUcId: 99999 }],
    }
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        {
          id: 7,
          courseId: 22841,
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 2,
          sigarraUcId: null,
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(dumpData)))
    const reason = 'ambiguous (courseId, acronym) match — 2 incoming units share "BD"'

    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 12345)?.action).toEqual({
      kind: 'skip',
      reason,
    })
    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 99999)?.action).toEqual({
      kind: 'skip',
      reason,
    })
  })

  it('never re-matches a row that already carries a different sigarraUcId', () => {
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        // The legacy natural key (courseId, acronym) would match,
        // but this row already carries id 111 while the dump says 12345 —
        // Sigarra reissued the id, and re-stamping would absorb row 7's
        // identity instead of leaving it for the stale report.
        {
          id: 7,
          courseId: 22841,
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 2,
          sigarraUcId: 111,
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(VALID_DUMP)))

    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 12345)?.action).toEqual({ kind: 'create' })
    expect(plan.stale.courseUnits).toBe(1)
  })

  it('matches a legacy row stored with underscores for a dotted dump acronym', () => {
    // The pre-v4 scraper replaced dots with underscores ('A.B' → 'A_B').
    const dumpData: V5DumpData = {
      ...VALID_DUMP,
      courseUnits: [UNIT_BD, UNIT_IPC, { ...UNIT_BD, acronym: 'B.D', sigarraUcId: 12347 }],
    }
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        {
          id: 7,
          courseId: 22841,
          acronym: 'B_D',
          name: 'Bases de Dados',
          courseUnitYear: 1,
          sigarraUcId: null,
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(dumpData)))

    expect(plan.courseUnits.find(({ unit }) => unit.acronym === 'B.D')?.action).toEqual({
      kind: 'update',
      rowId: 7,
    })
    expect(plan.courseUnits.find(({ unit }) => unit.sigarraUcId === 12345)?.action).toEqual({ kind: 'create' })
  })

  it('still skips when the underscored fallback matches several rows', () => {
    const dumpData: V5DumpData = {
      ...VALID_DUMP,
      courseUnits: [UNIT_BD, UNIT_IPC, { ...UNIT_BD, acronym: 'B.D', sigarraUcId: 12347 }],
    }
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        {
          id: 7,
          courseId: 22841,
          acronym: 'B_D',
          name: 'Bases de Dados',
          courseUnitYear: 1,
          sigarraUcId: null,
        },
        {
          id: 8,
          courseId: 22841,
          acronym: 'B_D',
          name: 'Bases de Dados (seminar)',
          courseUnitYear: 2,
          sigarraUcId: null,
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(dumpData)))

    expect(plan.courseUnits.find(({ unit }) => unit.acronym === 'B.D')?.action).toEqual({
      kind: 'skip',
      reason: 'ambiguous (courseId, acronym) match — database rows 7, 8',
    })
  })

  it('reports occurrences that already exist as updates carrying their unit key', () => {
    const db: DbState = {
      ...EMPTY_DB,
      occurrences: [
        { id: 586990, year: 2026, courseUnitId: 7, courseId: 22841, semester: 1, ects: 5, url: OCC_BD.url, hash: '' },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(VALID_DUMP)))

    const action = plan.occurrences.find(
      ({ occurrence }) => occurrence.id === 586990 && occurrence.year === 2026,
    )?.action
    expect(action).toEqual({ kind: 'update', unitKey: '22841:12345' })
  })

  it('counts an occurrence that differs only in hash as unchanged', () => {
    const db: DbState = {
      ...EMPTY_DB,
      courseUnits: [
        {
          id: 7,
          courseId: 22841,
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 2,
          sigarraUcId: 12345,
        },
      ],
      // A hash a future schedule sync would store; the dump carries ''.
      occurrences: [
        {
          id: 586990,
          year: 2026,
          courseUnitId: 7,
          courseId: 22841,
          semester: 1,
          ects: 6,
          url: OCC_BD.url,
          hash: 'a-real-hash',
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(VALID_DUMP)))

    expect(
      plan.occurrences.find(({ occurrence }) => occurrence.id === 586990 && occurrence.year === 2026)?.action,
    ).toEqual({ kind: 'unchanged' })
  })

  // -- applying (the write layer) ---------------------------------------------

  it('applyPlan creates, adopts, re-points and never touches hash', async () => {
    const db: DbState = {
      ...EMPTY_DB,
      faculties: [FACULTY],
      courses: [COURSE_L, COURSE_M],
      facultyCourses: [],
      courseUnits: [
        // A pre-v4 row the plan adopts for the dump's BD (12345).
        {
          id: 7,
          courseId: 22841,
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 1,
          sigarraUcId: null,
        },
      ],
      occurrences: [
        // BD 2026 exists with an ects drift and a real (future) sync hash.
        {
          id: 586990,
          year: 2026,
          courseUnitId: 7,
          courseId: 22841,
          semester: 1,
          ects: 5,
          url: OCC_BD.url,
          hash: 'a-real-hash',
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(VALID_DUMP)))

    // A fake tx implementing exactly the surface applyPlan uses: it records
    // every call, and CourseUnit.createAll answers with invented ids — what
    // the real client returns from INSERT ... RETURNING.
    const writes: Array<{ model: string; op: string; filter?: unknown; data: unknown }> = []
    const record = (model: string, op: string, data: unknown, filter?: unknown): PromiseLike<unknown> => {
      writes.push({ model, op, filter, data })
      return Promise.resolve(null)
    }
    const tx: IngestTx = {
      orm: {
        public: {
          Faculty: {
            create: (data) => record('Faculty', 'create', data),
            where: (filter) => ({ update: (data) => record('Faculty', 'update', data, filter) }),
          },
          Course: {
            create: (data) => record('Course', 'create', data),
            where: (filter) => ({ update: (data) => record('Course', 'update', data, filter) }),
          },
          FacultyCourse: {
            createAll: (data) => record('FacultyCourse', 'createAll', data),
          },
          CourseUnit: {
            where: (filter) => ({ update: (data) => record('CourseUnit', 'update', data, filter) }),
            createAll: (data) => {
              writes.push({ model: 'CourseUnit', op: 'createAll', data })
              return Promise.resolve(data.map((row, index) => ({ ...row, id: 100 + index })))
            },
          },
          Occurrence: {
            create: (data) => record('Occurrence', 'create', data),
            where: (filter) => ({ update: (data) => record('Occurrence', 'update', data, filter) }),
          },
        },
      },
    }

    await applyPlan(tx, plan)

    const find = (model: string, op: string) => writes.filter((w) => w.model === model && w.op === op)

    // The faculty and both courses already exist: nothing may touch them.
    expect(writes.filter((w) => w.model === 'Faculty' || w.model === 'Course')).toEqual([])

    // Missing faculty-course links are created.
    expect(find('FacultyCourse', 'createAll')[0]?.data).toEqual([
      { facultyId: 'feup', courseId: 22841 },
      { facultyId: 'feup', courseId: 22862 },
    ])

    // The adopted row is updated in place and stamped with the dump's id.
    expect(find('CourseUnit', 'update')).toEqual([
      {
        model: 'CourseUnit',
        op: 'update',
        filter: { id: 7 },
        data: {
          acronym: 'BD',
          name: 'Bases de Dados',
          courseUnitYear: 2,
          sigarraUcId: 12345,
        },
      },
    ])

    // The unit with no row is created, and its fresh id is what the new
    // occurrences point at (adopted BD keeps row 7).
    expect(find('CourseUnit', 'createAll')[0]?.data).toEqual([
      {
        courseId: 22841,
        acronym: 'IPC',
        name: 'Interação Pessoa Computador',
        courseUnitYear: 3,
        sigarraUcId: 12346,
      },
    ])
    expect(find('Occurrence', 'create').map((w) => w.data)).toEqual([
      { id: 586990, year: 2025, courseUnitId: 7, courseId: 22841, semester: 1, ects: 6, url: OCC_BD.url },
      { id: 587000, year: 2026, courseUnitId: 100, courseId: 22841, semester: 2, ects: 4.5, url: OCC_IPC.url },
    ])

    // The existing occurrence is parked on a temporary semester first, then
    // updated — ects corrected, hash untouched.
    expect(find('Occurrence', 'update')).toEqual([
      {
        model: 'Occurrence',
        op: 'update',
        filter: { id: 586990, year: 2026 },
        data: { semester: -1 },
      },
      {
        model: 'Occurrence',
        op: 'update',
        filter: { id: 586990, year: 2026 },
        data: { courseUnitId: 7, courseId: 22841, semester: 1, ects: 6, url: OCC_BD.url },
      },
    ])
  })

  it('vacates an existing semester key before creating a new occurrence in that semester', async () => {
    const dump = loadDump(
      tempDump({
        ...VALID_DUMP,
        occurrences: [
          { ...OCC_BD, id: 586900, semester: 1 },
          { ...OCC_BD, id: 586990, semester: 2 },
        ],
      }),
    )
    const afterIngest = dbStateAfterIngest(dump)
    const unitId = afterIngest.occurrences.find((occurrence) => occurrence.id === 586990)!.courseUnitId
    const initialDb: DbState = {
      ...afterIngest,
      occurrences: [
        {
          id: 586990,
          year: 2026,
          courseUnitId: unitId,
          courseId: 22841,
          semester: 1,
          ects: OCC_BD.ects,
          url: OCC_BD.url,
          hash: '',
        },
      ],
    }
    const plan = planCatalog(initialDb, dump)
    expect(plan.occurrences.map(({ occurrence, action }) => [occurrence.id, action.kind])).toEqual([
      [586900, 'create'],
      [586990, 'update'],
    ])

    const { tx, rows } = occurrenceConstraintTx(initialDb.occurrences)
    await applyPlan(tx, plan)

    expect(rows.get('586900:2026')?.semester).toBe(1)
    expect(rows.get('586990:2026')?.semester).toBe(2)
  })

  it('handles a semester swap between two existing occurrences', async () => {
    const dump = loadDump(
      tempDump({
        ...VALID_DUMP,
        occurrences: [
          { ...OCC_BD, id: 586990, semester: 2 },
          { ...OCC_BD, id: 586991, semester: 1 },
        ],
      }),
    )
    const afterIngest = dbStateAfterIngest(dump)
    const unitId = afterIngest.occurrences.find((occurrence) => occurrence.id === 586990)!.courseUnitId
    const initialDb: DbState = {
      ...afterIngest,
      occurrences: [
        {
          id: 586990,
          year: 2026,
          courseUnitId: unitId,
          courseId: 22841,
          semester: 1,
          ects: OCC_BD.ects,
          url: OCC_BD.url,
          hash: '',
        },
        {
          id: 586991,
          year: 2026,
          courseUnitId: unitId,
          courseId: 22841,
          semester: 2,
          ects: OCC_BD.ects,
          url: OCC_BD.url,
          hash: '',
        },
      ],
    }
    const plan = planCatalog(initialDb, dump)
    expect(plan.occurrences.map(({ action }) => action.kind)).toEqual(['update', 'update'])

    const { tx, rows } = occurrenceConstraintTx(initialDb.occurrences)
    await applyPlan(tx, plan)

    expect(rows.get('586990:2026')?.semester).toBe(2)
    expect(rows.get('586991:2026')?.semester).toBe(1)
  })

  // -- stale reporting --------------------------------------------------------

  it('counts stale courses and stale sigarra-tagged units without ever deleting them', () => {
    const db: DbState = {
      ...EMPTY_DB,
      courses: [{ id: 999, acronym: 'OLD', name: 'Retired course', courseType: 'L', year: 2020, url: 'https://old' }],
      courseUnits: [
        // sigarraUcId set but absent from the dump → stale.
        {
          id: 55,
          courseId: 22841,
          acronym: 'STALE',
          name: 'A retired unit',
          courseUnitYear: 1,
          sigarraUcId: 77777,
        },
        // pre-v4 row without an id → not stale, just unadopted.
        {
          id: 56,
          courseId: 22841,
          acronym: 'LEGACY',
          name: 'A pre-v4 unit',
          courseUnitYear: 1,
          sigarraUcId: null,
        },
      ],
    }
    const plan = planCatalog(db, loadDump(tempDump(VALID_DUMP)))

    expect(plan.stale).toEqual({ courses: 1, courseUnits: 1 })
  })
})
