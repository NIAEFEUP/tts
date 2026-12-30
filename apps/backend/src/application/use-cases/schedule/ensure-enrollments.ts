import type { EnrollmentRepository, EnrollmentSyncState } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'

export type EnsureEnrollmentsResult =
  | { kind: 'initialized' }
  | { kind: 'missing-classes'; missing: ScheduleEnrollment[] }
  | { kind: 'failed'; error: Error }

/** Ensures a student has saved enrollments, and that they are recent when a TTL is set. */
export type EnsureEnrollments = (userId: string) => Promise<EnsureEnrollmentsResult>

/** Below the 30 s idle timeout: Sigarra's weekly fallback can take longer than that. */
export const DEFAULT_STALE_REFRESH_WAIT_MS = 10_000

export type EnsureEnrollmentsDeps = {
  sync: ScheduleSync
  enrollments: Pick<EnrollmentRepository, 'getSyncState' | 'fillForUserIfEmpty' | 'refreshForUser'>
  /** Age at which saved enrollments are refreshed. Omit to sync on the first visit only. */
  ttlMinutes?: number
  /** How long after a stale refresh starts reads stop waiting and serve the saved rows. */
  staleRefreshWaitMs?: number
  now?: () => number
  log?: Pick<Console, 'warn'>
}

type PendingSync = { result: Promise<EnsureEnrollmentsResult>; startedAt: number }

const errorOf = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))

/**
 * Syncs a student's enrollments from Sigarra before they are read: always on
 * the first visit, and again once they are older than `ttlMinutes` when it is
 * set. Rows without a marker have an unknown age and count as stale.
 *
 * Read routes keep serving the stored state when this fails and retry on the
 * next visit, since nothing was written. Callers that must not proceed on a
 * failed load (admin acceptance) inspect the returned outcome. Concurrent
 * callers for the same student share one fetch, so the schedule and
 * eligible-occurrences requests the exchange page fires in parallel do not hit
 * Sigarra twice.
 */
export function createEnsureEnrollments({
  sync,
  enrollments,
  ttlMinutes,
  staleRefreshWaitMs = DEFAULT_STALE_REFRESH_WAIT_MS,
  now = Date.now,
  log = console,
}: EnsureEnrollmentsDeps): EnsureEnrollments {
  const inFlight = new Map<string, PendingSync>()

  // An unknown user has nothing to sync; the regular read path answers for it.
  function needsSync(state: EnrollmentSyncState | null): state is EnrollmentSyncState {
    if (!state) return false
    if (!state.initialized) return true
    if (ttlMinutes === undefined) return false
    return state.syncedAt === null || now() - state.syncedAt >= ttlMinutes * 60_000
  }

  async function syncOnce(userId: string): Promise<EnsureEnrollmentsResult> {
    try {
      const state = await enrollments.getSyncState(userId)
      if (!needsSync(state)) return { kind: 'initialized' }

      const latest = await sync.fetchEnrollments(userId)

      // Both writes are conditional: an explicit refresh or admin decision that
      // landed while the Sigarra fetch was in flight wins over this snapshot.
      // An empty Sigarra answer is still saved as an initialized empty
      // schedule, so a student with no classes is not refetched on every visit.
      const result = state.initialized
        ? await enrollments.refreshForUser(userId, latest, state.syncedAt)
        : await enrollments.fillForUserIfEmpty(userId, latest)
      if (result.kind === 'missing-classes') {
        log.warn(
          `Auto schedule sync for user ${userId} found ${result.missing.length} class(es) missing from the catalog; enrollments left untouched`,
        )
        return { kind: 'missing-classes', missing: result.missing }
      }
      return { kind: 'initialized' }
    } catch (error) {
      const failure = errorOf(error)
      log.warn(`Auto schedule sync failed for user ${userId}: ${failure.message}`)
      return { kind: 'failed', error: failure }
    }
  }

  /** Gives up waiting, not syncing: the refresh still saves its result when it lands. */
  async function waitForStaleRefresh({ result, startedAt }: PendingSync): Promise<EnsureEnrollmentsResult> {
    // Counted from the start of the refresh, so later reads do not wait the full limit again.
    const remainingMs = startedAt + staleRefreshWaitMs - now()
    if (remainingMs <= 0) return { kind: 'initialized' }

    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<EnsureEnrollmentsResult>((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'initialized' }), remainingMs)
    })
    try {
      return await Promise.race([result, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  return async (userId) => {
    // A read after an explicit refresh/admin decision must not wait for an
    // older pending sync now that the saved rows are current; that older fetch
    // skips its conditional save when it lands.
    const state = await enrollments.getSyncState(userId)
    if (!needsSync(state)) return { kind: 'initialized' }

    let pending = inFlight.get(userId)
    if (!pending) {
      const started: PendingSync = {
        startedAt: now(),
        result: syncOnce(userId).finally(() => {
          if (inFlight.get(userId) === started) inFlight.delete(userId)
        }),
      }
      inFlight.set(userId, started)
      pending = started
    }

    return state.initialized ? waitForStaleRefresh(pending) : pending.result
  }
}
