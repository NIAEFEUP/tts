import type {
  CatalogClassSource,
  CatalogClassSyncState,
  CatalogClassSyncStore,
} from '@/domain/ports/catalog-class-sync'

export type EnsureOccurrenceClassesResult =
  | { status: 'fresh'; classesSyncedAt: Date }
  | { status: 'refreshed'; classesSyncedAt: Date }
  | { status: 'empty'; attemptedAt: Date }
  | { status: 'backoff'; attemptedAt: Date }
  | { status: 'busy' }
  | { status: 'missing' }
  | { status: 'failed'; error: Error }

export type EnsureOccurrenceClasses = (input: { id: number; year: number }) => Promise<EnsureOccurrenceClassesResult>

export type EnsureOccurrenceClassesDeps = {
  source: CatalogClassSource
  store: CatalogClassSyncStore
  ttlMinutes: number
  retryMinutes: number
  now?: () => Date
  leaseMs?: number
  maxConcurrent?: number
  log?: Pick<Console, 'warn'>
}

const DEFAULT_LEASE_MS = 2 * 60 * 1000
const DEFAULT_MAX_CONCURRENT = 2

function createSemaphore(maxConcurrent: number) {
  let active = 0
  const waiters: Array<() => void> = []

  return async function withSlot<T>(work: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) {
      await new Promise<void>((resolve) => waiters.push(resolve))
    } else {
      active++
    }

    try {
      return await work()
    } finally {
      const next = waiters.shift()
      if (next) next()
      else active--
    }
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const errorOf = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))

/**
 * Lazily refreshes one occurrence's classes/schedule from Sigarra (#1069).
 *
 * The read path calls this on every `GET /v1/occurrences/:id/classes`: fresh
 * rows within the TTL are served without a fetch, stale rows refresh, and
 * failures/empty timetables are negative-cached through the retry window. An
 * in-process single-flight map collapses concurrent callers in one instance
 * and the DB lease collapses them across instances. The use case never throws
 * to the route — every failure becomes a `failed` result.
 */
export function createEnsureOccurrenceClasses({
  source,
  store,
  ttlMinutes,
  retryMinutes,
  now,
  leaseMs,
  maxConcurrent = DEFAULT_MAX_CONCURRENT,
  log = console,
}: EnsureOccurrenceClassesDeps): EnsureOccurrenceClasses {
  const clock = now ?? (() => new Date())
  const ttlMs = ttlMinutes * 60 * 1000
  const retryMs = retryMinutes * 60 * 1000
  const leaseDurationMs = leaseMs ?? DEFAULT_LEASE_MS
  const withSlot = createSemaphore(maxConcurrent)
  const inFlight = new Map<string, Promise<EnsureOccurrenceClassesResult>>()

  const isFresh = (state: CatalogClassSyncState, at: Date) =>
    state.classesSyncedAt !== null && at.getTime() - state.classesSyncedAt.getTime() < ttlMs

  const isBackoff = (state: CatalogClassSyncState, at: Date) => {
    const attemptedAt = state.classesSyncAttemptedAt
    if (attemptedAt === null) return false

    const lastSuccess = state.classesSyncedAt?.getTime() ?? null
    const lastAttempt = attemptedAt.getTime()
    if (lastSuccess !== null && lastAttempt <= lastSuccess) return false

    return at.getTime() - lastAttempt < retryMs
  }

  const safeFinish = async (id: number, year: number, lockedUntil: Date, attemptedAt: Date) => {
    try {
      await store.finishSync(id, year, lockedUntil, attemptedAt)
    } catch (error) {
      log.warn(`Failed to record class sync attempt for occurrence ${id}/${year}: ${messageOf(error)}`)
    }
  }

  const safeRelease = async (id: number, year: number, lockedUntil: Date) => {
    try {
      await store.releaseSync(id, year, lockedUntil)
    } catch (error) {
      log.warn(`Failed to release class sync lease for occurrence ${id}/${year}: ${messageOf(error)}`)
    }
  }

  async function run({ id, year }: { id: number; year: number }): Promise<EnsureOccurrenceClassesResult> {
    let heldLease: Date | null = null

    try {
      const state = await store.getSyncState(id, year)
      if (!state) return { status: 'missing' }

      const at = clock()
      if (isFresh(state, at)) return { status: 'fresh', classesSyncedAt: state.classesSyncedAt! }
      if (isBackoff(state, at)) return { status: 'backoff', attemptedAt: state.classesSyncAttemptedAt! }

      // Acquire a semaphore slot before claiming so queued requests never hold
      // a lease while they wait; the lease clock starts once a slot is free.
      return await withSlot(async () => {
        const lockedUntil = new Date(clock().getTime() + leaseDurationMs)
        if (!(await store.claimSync(id, year, lockedUntil))) return { status: 'busy' }
        heldLease = lockedUntil

        const afterClaim = await store.getSyncState(id, year)
        if (!afterClaim) {
          await safeRelease(id, year, lockedUntil)
          heldLease = null
          return { status: 'missing' }
        }

        const afterClaimAt = clock()
        if (isFresh(afterClaim, afterClaimAt)) {
          await safeRelease(id, year, lockedUntil)
          heldLease = null
          return { status: 'fresh', classesSyncedAt: afterClaim.classesSyncedAt! }
        }
        if (isBackoff(afterClaim, afterClaimAt)) {
          await safeRelease(id, year, lockedUntil)
          heldLease = null
          return { status: 'backoff', attemptedAt: afterClaim.classesSyncAttemptedAt! }
        }

        try {
          const schedule = await source.fetchSchedule(afterClaim.occurrence)

          if (schedule.lessons.length === 0) {
            const attemptedAt = clock()
            await safeFinish(id, year, lockedUntil, attemptedAt)
            heldLease = null
            return { status: 'empty', attemptedAt }
          }

          await store.applySchedule(afterClaim.occurrence, schedule, { lockedUntil })
          // applySchedule already stamped both timestamps with the DB clock;
          // only clear the lease and return the stored success anchor.
          await safeRelease(id, year, lockedUntil)
          heldLease = null
          const stored = await store.getSyncState(id, year)
          return { status: 'refreshed', classesSyncedAt: stored?.classesSyncedAt ?? clock() }
        } catch (error) {
          const attemptedAt = clock()
          await safeFinish(id, year, lockedUntil, attemptedAt)
          heldLease = null
          const failure = errorOf(error)
          log.warn(`Class refresh failed for occurrence ${id}/${year}: ${failure.message}`)
          return { status: 'failed', error: failure }
        }
      })
    } catch (error) {
      if (heldLease) await safeRelease(id, year, heldLease)
      const failure = errorOf(error)
      log.warn(`Class refresh failed for occurrence ${id}/${year}: ${failure.message}`)
      return { status: 'failed', error: failure }
    }
  }

  return ({ id, year }) => {
    const key = `${id}:${year}`
    const pending = inFlight.get(key)
    if (pending) return pending

    const promise = run({ id, year }).finally(() => {
      if (inFlight.get(key) === promise) inFlight.delete(key)
    })
    inFlight.set(key, promise)
    return promise
  }
}
