import { describe } from 'bun:test'

import type { Db } from '@/infrastructure/database/prisma'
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

export type TransactionClient = Parameters<Parameters<Db['transaction']>[0]>[0]

export type HeldTransactionLock<T = void> = {
  /** Transaction id of the connection holding the lock. */
  xid: string
  /** Lets the holding transaction run its `afterRelease` writes and commit. */
  release: () => void
  /** Resolves when the holding transaction commits. */
  result: Promise<T>
}

/**
 * Starts a transaction, runs `lock` to take the rows the test wants to hold,
 * and keeps the transaction open until `release()` is called. The transaction
 * id lets `waitForLockWaiters` prove a concurrent query is actually blocked on
 * those rows instead of relying on a fixed sleep. `afterRelease` runs while the
 * transaction still holds the rows, just before it commits.
 */
export async function holdTransactionLock<T = void>(
  lock: (tx: TransactionClient) => Promise<unknown>,
  afterRelease?: (tx: TransactionClient) => Promise<T>,
): Promise<HeldTransactionLock<T>> {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let acquired!: (xid: string) => void
  const locked = new Promise<string>((resolve) => {
    acquired = resolve
  })

  const result = db.transaction(async (tx) => {
    await lock(tx)
    const xidPlan = db.raw.sql`SELECT pg_current_xact_id()::text AS "xid"`.returnsRow({ xid: 'pg/text@1' }).build()
    const [holder] = await tx.query(xidPlan)
    acquired(holder?.xid ?? '')
    await held
    return afterRelease ? afterRelease(tx) : (undefined as T)
  })

  // If acquiring the lock throws, surface that failure instead of hanging on
  // the `locked` promise forever. Returning an outcome instead of throwing from
  // this branch avoids an unhandled rejection if the holder later fails after
  // `locked` has already won the race.
  const finished = result.then(
    () => ({ kind: 'finished' as const }),
    (error: unknown) => ({ kind: 'failed' as const, error }),
  )
  const acquiredOutcome = await Promise.race([locked.then((xid) => ({ kind: 'locked' as const, xid })), finished])
  if (acquiredOutcome.kind === 'failed') throw acquiredOutcome.error
  if (acquiredOutcome.kind === 'finished') {
    throw new Error('Lock holder transaction finished before reporting its lock')
  }

  return { xid: acquiredOutcome.xid, release, result }
}

async function countLockWaiters(xid: string): Promise<number> {
  const plan = db.raw.sql`
    WITH RECURSIVE holder AS (
      SELECT pid
      FROM pg_locks
      WHERE locktype = 'transactionid' AND granted AND transactionid::text = ${xid}
      LIMIT 1
    ),
    blocked(pid) AS (
      SELECT activity.pid
      FROM pg_stat_activity activity, holder
      WHERE activity.datname = current_database()
        AND activity.pid <> holder.pid
        AND holder.pid = ANY (pg_blocking_pids(activity.pid))
      UNION
      SELECT activity.pid
      FROM pg_stat_activity activity
      JOIN blocked ON blocked.pid = ANY (pg_blocking_pids(activity.pid))
      WHERE activity.datname = current_database()
    )
    SELECT count(*)::int AS "waiting" FROM blocked
  `
    .returnsRow({ waiting: 'pg/int4@1' })
    .build()
  const [row] = await db.runtime().query(plan)
  return row?.waiting ?? 0
}

/**
 * Polls `pg_locks` until at least `minimum` queries are blocked on a lock held
 * by the transaction `xid`. Fails with `onTimeout` if the expected contention
 * never appears.
 */
export async function waitForLockWaiters(
  xid: string,
  options: { minimum?: number; timeoutMs?: number; onTimeout?: string } = {},
): Promise<void> {
  const minimum = options.minimum ?? 1
  const timeoutMs = options.timeoutMs ?? 5_000
  const deadline = Date.now() + timeoutMs

  while ((await countLockWaiters(xid)) < minimum) {
    if (Date.now() > deadline) {
      throw new Error(options.onTimeout ?? 'operation never blocked on the held lock')
    }
    await Bun.sleep(5)
  }
}

function postgresSqlState(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const record = error as { code?: unknown; sqlState?: unknown; cause?: unknown }
  if (typeof record.sqlState === 'string') return record.sqlState
  if (typeof record.code === 'string') return record.code
  return postgresSqlState(record.cause)
}

type SettledOutcome<T> = { status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown }

/** Attaches rejection handling immediately so failures never go unobserved. */
function settle<T>(promise: Promise<T>): Promise<SettledOutcome<T>> {
  return promise.then(
    (value) => ({ status: 'fulfilled' as const, value }),
    (reason: unknown) => ({ status: 'rejected' as const, reason }),
  )
}

function unwrapSettled<T extends readonly unknown[]>(settled: { readonly [K in keyof T]: SettledOutcome<T[K]> }): T {
  for (const result of settled) {
    if (result.status === 'rejected' && postgresSqlState(result.reason) === '40P01') {
      throw new Error('Concurrent operations deadlocked (PostgreSQL 40P01)', { cause: result.reason })
    }
  }
  for (const result of settled) {
    if (result.status === 'rejected') throw result.reason
  }
  return settled.map((result) => (result as { status: 'fulfilled'; value: unknown }).value) as unknown as T
}

/**
 * Awaits concurrent operations and fails clearly if any of them hit a Postgres
 * deadlock (`40P01`). Use instead of bare `Promise.all` so a deadlock cannot be
 * mistaken for one of the expected refusal outcomes.
 */
export async function raceWithoutDeadlock<T extends readonly unknown[]>(operations: {
  readonly [K in keyof T]: Promise<T[K]>
}): Promise<{ [K in keyof T]: T[K] }> {
  const settled = await Promise.all(operations.map((operation) => settle(operation)))
  return unwrapSettled(settled as { readonly [K in keyof T]: SettledOutcome<T[K]> })
}

/**
 * Holds a row lock, starts the contended operations, waits until `minimum`
 * queries are actually blocked on the lock, then releases it and settles both
 * the holder transaction and every operation.
 *
 * Cleanup is guaranteed if waiter detection fails: the holder is always
 * released and every started promise has a rejection handler attached
 * immediately, so a polling failure cannot leave locks or connections open for
 * fixture cleanup. Deadlocks and other failures are surfaced after draining.
 */
export async function raceWhileHoldingLock<const Ops extends readonly Promise<unknown>[], T = void>(options: {
  lock: (tx: TransactionClient) => Promise<unknown>
  afterRelease?: (tx: TransactionClient) => Promise<T>
  start: () => Ops
  minimum?: number
  onTimeout: string
}): Promise<{ holder: T; results: { readonly [K in keyof Ops]: Awaited<Ops[K]> } }> {
  const held = await holdTransactionLock(options.lock, options.afterRelease)
  const holderOutcome = settle(held.result)
  let operations: Ops
  try {
    operations = options.start()
  } catch (error) {
    held.release()
    await holderOutcome
    throw error
  }
  const operationOutcomes = operations.map((operation) => settle(operation))
  const outcomes = [holderOutcome, ...operationOutcomes]
  const releaseAndDrain = async (): Promise<SettledOutcome<unknown>[]> => {
    held.release()
    return Promise.all(outcomes)
  }

  try {
    await waitForLockWaiters(held.xid, {
      minimum: options.minimum ?? operations.length,
      onTimeout: options.onTimeout,
    })
  } catch (error) {
    await releaseAndDrain()
    throw error
  }

  const settled = await releaseAndDrain()
  const [holderResult, ...operationResults] = settled
  const settledValues = unwrapSettled([holderResult, ...operationResults] as const)
  return {
    holder: settledValues[0] as T,
    results: settledValues.slice(1) as unknown as { readonly [K in keyof Ops]: Awaited<Ops[K]> },
  }
}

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
