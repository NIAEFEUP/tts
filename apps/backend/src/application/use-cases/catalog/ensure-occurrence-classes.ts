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
  leaseMs,
  maxConcurrent = DEFAULT_MAX_CONCURRENT,
  log = console,
}: EnsureOccurrenceClassesDeps): EnsureOccurrenceClasses {
  const ttlMs = ttlMinutes * 60 * 1000
  const retryMs = retryMinutes * 60 * 1000
  const leaseDurationMs = leaseMs ?? DEFAULT_LEASE_MS
  const withSlot = createSemaphore(maxConcurrent)
  const inFlight = new Map<string, Promise<EnsureOccurrenceClassesResult>>()

  const isFresh = (state: CatalogClassSyncState) =>
    state.classesSyncedAt !== null && state.now.getTime() - state.classesSyncedAt.getTime() < ttlMs

  const isBackoff = (state: CatalogClassSyncState) => {
    const attemptedAt = state.classesSyncAttemptedAt
    if (attemptedAt === null) return false

    const lastSuccess = state.classesSyncedAt?.getTime() ?? null
    const lastAttempt = attemptedAt.getTime()
    if (lastSuccess !== null && lastAttempt <= lastSuccess) return false

    return state.now.getTime() - lastAttempt < retryMs
  }

  const safeFinish = async (id: number, year: number, lockedUntil: Date): Promise<Date | null> => {
    try {
      return await store.finishSync(id, year, lockedUntil)
    } catch (error) {
      log.warn(`Failed to record class sync attempt for occurrence ${id}/${year}: ${messageOf(error)}`)
      return null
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

      if (isFresh(state)) return { status: 'fresh', classesSyncedAt: state.classesSyncedAt! }
      if (isBackoff(state)) return { status: 'backoff', attemptedAt: state.classesSyncAttemptedAt! }

      // Acquire a semaphore slot before claiming so queued requests never hold
      // a lease while they wait; the database clock starts the lease.
      return await withSlot(async () => {
        const lockedUntil = await store.claimSync(id, year, leaseDurationMs)
        if (!lockedUntil) return { status: 'busy' }
        heldLease = lockedUntil

        const afterClaim = await store.getSyncState(id, year)
        if (!afterClaim) {
          await safeRelease(id, year, lockedUntil)
          heldLease = null
          return { status: 'missing' }
        }

        if (isFresh(afterClaim)) {
          await safeRelease(id, year, lockedUntil)
          heldLease = null
          return { status: 'fresh', classesSyncedAt: afterClaim.classesSyncedAt! }
        }
        if (isBackoff(afterClaim)) {
          await safeRelease(id, year, lockedUntil)
          heldLease = null
          return { status: 'backoff', attemptedAt: afterClaim.classesSyncAttemptedAt! }
        }

        try {
          const schedule = await source.fetchSchedule(afterClaim.occurrence)

          if (schedule.lessons.length === 0) {
            const attemptedAt = (await safeFinish(id, year, lockedUntil)) ?? afterClaim.now
            heldLease = null
            return { status: 'empty', attemptedAt }
          }

          await store.applySchedule(afterClaim.occurrence, schedule, { lockedUntil })
          // applySchedule already stamped both timestamps with the DB clock;
          // only clear the lease and return the stored success anchor.
          await safeRelease(id, year, lockedUntil)
          heldLease = null
          const stored = await store.getSyncState(id, year)
          return { status: 'refreshed', classesSyncedAt: stored?.classesSyncedAt ?? afterClaim.now }
        } catch (error) {
          await safeFinish(id, year, lockedUntil)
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
