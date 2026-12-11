// Ingest the scraper's v4 catalog dump (`database.db`, SQLite) into Postgres
// with a non-destructive upsert. THE production-safe catalog refresh.
//
// Unlike `db:seed` / `db:seed:demo` there is deliberately NO loopback guard:
// this command must be able to run against production, because it never
// truncates and never deletes — it upserts faculties, courses, faculty-course
// links, course units and occurrences, and never touches users, classes,
// schedule slots, enrollments, exchanges or planner state. FacultyCourse links
// are create-missing only (a link is never removed).
//
// Two phases, both required before any write happens:
//
//   VALIDATE — every promise the v4 scraper makes is checked up front
//   (reference integrity, course_type vocabulary, curricular-year range,
//   numeric ects, duplicate keys, empty text). ALL problems are collected
//   into one listing; if there are any, the script prints them and exits
//   non-zero having written nothing.
//
//   UPSERT — one db.transaction: CourseUnit rows are matched first by
//   (courseId, sigarraUcId), else by the legacy (courseId, acronym,
//   semester) key; an ambiguous match is skipped with a warning instead of
//   guessed at (see ingest-catalog-core.ts for the full rule). Occurrences
//   follow their unit, and Occurrence.hash is never written — the schedule
//   sync owns it. A stale report closes the run: counts only, no deletes.
//
// Usage:
//   bun run catalog:ingest                  # upsert repo-root database.db
//   bun run catalog:ingest -- --dry-run    # print the plan, write nothing
//   bun run catalog:ingest -- --source /path/to/database.db
//
// Runs under bun, not tsx: it reads the dump with bun:sqlite, which does not
// exist on Node (`catalog:extract` runs under bun for the same reason). Env
// still goes through varlock (`DATABASE_URL`), like every other db script.

import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { db } from '@/infrastructure/database/prisma'

import {
  planCatalog,
  readDump,
  summarizePlan,
  unitKey,
  validateDump,
  type CatalogPlan,
  type DbState,
} from './ingest-catalog-core'

const HERE = dirname(fileURLToPath(import.meta.url))
// Repo root, same convention as scripts/extract-catalog.ts — that file lives
// one directory less deep, hence its three ../ to our four.
const DEFAULT_SOURCE = resolve(HERE, '../../../../database.db')

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

// --- arguments ---------------------------------------------------------------

type Args = { source: string; dryRun: boolean }

function parseArgs(argv: string[]): Args {
  let source = DEFAULT_SOURCE
  let dryRun = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--source') {
      const next = argv[i + 1]
      if (next === undefined || next === '') {
        throw new Error("--source needs a path (the scraper's database.db)")
      }
      source = resolve(next)
      i++
    } else {
      throw new Error(`Unknown argument "${arg}" — expected --source <path> or --dry-run`)
    }
  }

  return { source, dryRun }
}

// --- current database state ----------------------------------------------------

async function readDbState(): Promise<DbState> {
  const faculties = await db.orm.public.Faculty.select('acronym', 'name').all()
  const courses = await db.orm.public.Course.select('id', 'acronym', 'name', 'courseType', 'year', 'url').all()
  const facultyCourses = await db.orm.public.FacultyCourse.select('facultyId', 'courseId').all()
  const courseUnits = await db.orm.public.CourseUnit.select(
    'id',
    'courseId',
    'acronym',
    'name',
    'semester',
    'courseUnitYear',
    'sigarraUcId',
  ).all()
  const occurrences = await db.orm.public.Occurrence.select(
    'id',
    'year',
    'courseUnitId',
    'courseId',
    'ects',
    'url',
    'hash',
  ).all()

  return { faculties, courses, facultyCourses, courseUnits, occurrences }
}

// --- the write phase -----------------------------------------------------------

async function applyPlan(tx: Tx, plan: CatalogPlan): Promise<void> {
  // Order matters: faculties and courses first (links and units reference
  // them), course units before occurrences (occurrences re-point at them).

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
      semester: unit.semester,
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
            semester: unit.semester,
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

// --- reporting ----------------------------------------------------------------

function printPlan(plan: CatalogPlan): void {
  for (const { unit, action } of plan.courseUnits) {
    if (action.kind === 'skip') {
      console.warn(
        `Skipping course unit ${unit.acronym} (course ${unit.courseId}, sigarra uc ${unit.sigarraUcId}): ${action.reason}`,
      )
    }
  }
  for (const { occurrence, action } of plan.occurrences) {
    if (action.kind === 'skip') {
      console.warn(`Skipping occurrence ${occurrence.id}/${occurrence.year}: ${action.reason}`)
    }
  }

  const summary = summarizePlan(plan)
  const lines = [
    `  faculties:           ${summary.faculties.created} created, ${summary.faculties.updated} updated, ${summary.faculties.unchanged} unchanged`,
    `  courses:             ${summary.courses.created} created, ${summary.courses.updated} updated, ${summary.courses.unchanged} unchanged`,
    `  faculty-course links: ${summary.facultyCourseLinks.created} created, ${summary.facultyCourseLinks.alreadyPresent} already present`,
    `  course units:        ${summary.courseUnits.created} created, ${summary.courseUnits.updated} updated, ${summary.courseUnits.unchanged} unchanged, ${summary.courseUnits.skipped} skipped`,
    `  occurrences:         ${summary.occurrences.created} created, ${summary.occurrences.updated} updated, ${summary.occurrences.unchanged} unchanged, ${summary.occurrences.skipped} skipped`,
  ]
  console.log(`Catalog ingest plan:\n${lines.join('\n')}`)
  console.log(
    `Stale (reported only — this command never deletes):\n` +
      `  courses in the database missing from the dump: ${summary.stale.courses}\n` +
      `  course units with a sigarra id missing from the dump: ${summary.stale.courseUnits}`,
  )
}

// --- entry --------------------------------------------------------------------

async function main(): Promise<void> {
  const { source, dryRun } = parseArgs(process.argv.slice(2))

  const { raw, scrapeYear } = readDump(source)
  console.log(`Catalog dump: ${source} (scrape year: ${scrapeYear ?? 'unknown'})`)

  // Phase 1 — validate everything before touching Postgres at all.
  const { problems, dump } = validateDump(raw)
  if (dump === null) {
    console.error(`Catalog dump failed validation — ${problems.length} problem(s), nothing was written:`)
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exitCode = 1
    return
  }

  // Phase 2 — plan against the live state, then upsert in one transaction.
  try {
    const dbState = await readDbState()
    const plan = planCatalog(dbState, dump)

    printPlan(plan)

    if (dryRun) {
      console.log('Dry run — nothing was written.')
      return
    }

    await db.transaction(async (tx) => {
      await applyPlan(tx, plan)
    })
    console.log('Catalog ingest committed.')
  } finally {
    await db.close()
  }
}

await main()
