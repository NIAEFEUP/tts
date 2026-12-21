import { describe } from 'bun:test'

import { db } from '@/infrastructure/database/prisma'

// Shared plumbing for the Postgres-backed repository suites under
// `tests/integration`.
//
// These tests need a seeded database (`bun run db:seed:demo`) and are opt-in,
// so the default `bun run test` stays database-free. `bun run test:db` sets
// `RUN_DB_TESTS=1`; without it every suite here is reported as skipped.
export const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1'

// The default `bun run test` loads these files too and relies on the skip, so a
// missing opt-in there is expected. When `test:db` is what started the run,
// skipping every suite would print `0 pass` and exit 0 — fail loudly instead,
// so a broken command cannot masquerade as a green database run.
if (!RUN_DB_TESTS && process.env.npm_lifecycle_event === 'test:db') {
  throw new Error('`test:db` must set RUN_DB_TESTS=1 (see apps/backend/package.json)')
}

export const describeDb = RUN_DB_TESTS ? describe : describe.skip

export type OccurrenceKey = { id: number; year: number }

/**
 * Occurrences from the seeded catalog, one per Sigarra id so a test never gets
 * two rows that differ only by year (which would make "pick two occurrences"
 * flaky). Fails loudly when the database is not seeded instead of letting the
 * suite pass vacuously.
 */
export async function listOccurrences(limit = 2): Promise<OccurrenceKey[]> {
  const occurrences = await db.orm.public.Occurrence.select('id', 'year')
    .orderBy([(occurrence) => occurrence.id.asc(), (occurrence) => occurrence.year.asc()])
    .all()

  const seen = new Set<number>()
  const picked: OccurrenceKey[] = []
  for (const occurrence of occurrences) {
    if (seen.has(occurrence.id)) continue
    seen.add(occurrence.id)
    picked.push({ id: occurrence.id, year: occurrence.year })
    if (picked.length === limit) break
  }

  if (picked.length < limit) throw new Error('Run `bun run db:seed:demo` before the database tests')
  return picked
}

export type OccurrenceRow = OccurrenceKey & { courseId: number }

/**
 * Every occurrence row, including the same Sigarra id in different years.
 * Use this when the test must match a query that fans out over occurrence
 * rows (e.g. opening a course period); `listOccurrenceDetails` dedupes by id.
 */
export async function listOccurrenceRows(): Promise<OccurrenceRow[]> {
  return db.orm.public.Occurrence.select('id', 'year', 'courseId')
    .orderBy([(occurrence) => occurrence.id.asc(), (occurrence) => occurrence.year.asc()])
    .all()
}

export type OccurrenceDetails = OccurrenceKey & {
  courseId: number
  courseUnitId: number
  courseUnitYear: number
}

/**
 * Occurrence rows joined with the values the admin filters compare: the course
 * and the course unit's curricular year. One row per Sigarra id, same rule as
 * `listOccurrences`. Deduped by id — use `listOccurrenceRows` when every
 * `(id, year)` row matters.
 */
export async function listOccurrenceDetails(): Promise<OccurrenceDetails[]> {
  const occurrences = await db.orm.public.Occurrence.include('courseUnit', (unit) => unit.select('courseUnitYear'))
    .orderBy([(occurrence) => occurrence.id.asc(), (occurrence) => occurrence.year.asc()])
    .all()

  const seen = new Set<number>()
  const picked: OccurrenceDetails[] = []
  for (const occurrence of occurrences) {
    if (seen.has(occurrence.id)) continue
    seen.add(occurrence.id)

    const courseUnitYear = occurrence.courseUnit?.courseUnitYear
    if (courseUnitYear === undefined) {
      throw new Error(`Occurrence ${occurrence.id}:${occurrence.year} has no course unit`)
    }

    picked.push({
      id: occurrence.id,
      year: occurrence.year,
      courseId: occurrence.courseId,
      courseUnitId: occurrence.courseUnitId,
      courseUnitYear,
    })
  }
  return picked
}

export type ClassRow = { id: number; occurrenceId: number; occurrenceYear: number; name: string }

/** Every class in the catalog, ordered by id. */
export async function listClasses(): Promise<ClassRow[]> {
  return db.orm.public.Class.select('id', 'occurrenceId', 'occurrenceYear', 'name')
    .orderBy((classRow) => classRow.id.asc())
    .all()
}

/** Rows for the `User` table; tests use unique ids they delete in `afterAll`. */
export async function createTestUsers(
  users: Array<{ id: string; name: string; email?: string | null; role?: 'USER' | 'ADMIN' | 'SUPERUSER' }>,
): Promise<void> {
  await db.orm.public.User.createAll(
    users.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email ?? null,
      ...(user.role !== undefined ? { role: user.role } : {}),
    })),
  )
}

/**
 * Deletes users by id. Callers must remove their dependent rows first: the
 * request/user foreign keys are `Restrict`, not `Cascade`.
 */
export async function deleteTestUsers(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  await db.orm.public.User.where((user) => user.id.in(ids)).deleteAll()
}
