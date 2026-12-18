import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'

/** Ensures a student has saved enrollments, syncing them from Sigarra on first visit. */
export type EnsureEnrollments = (userId: string) => Promise<void>

export type EnsureEnrollmentsDeps = {
  sync: ScheduleSync
  enrollments: Pick<EnrollmentRepository, 'hasSyncedEnrollments' | 'fillForUserIfEmpty'>
  log?: Pick<Console, 'warn'>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * First-visit backfill: a student with no `Enrollment` rows is synced from
 * Sigarra and the result saved before the schedule is read, so the exchange
 * page is never empty for someone who was never synced.
 *
 * Sync failures never reach the caller: the read routes keep serving the
 * currently stored (empty) state and the next visit retries, since nothing
 * was written. Concurrent callers for the same student share one fetch, so
 * the schedule and eligible-occurrences requests the exchange page fires in
 * parallel do not hit Sigarra twice.
 */
export function createEnsureEnrollments({
  sync,
  enrollments,
  log = console,
}: EnsureEnrollmentsDeps): EnsureEnrollments {
  const inFlight = new Map<string, Promise<void>>()

  async function syncOnce(userId: string): Promise<void> {
    try {
      // A student with zero rows may still be initialized (accepted drop or a
      // refresh to empty): the marker tells that apart from a first visit.
      if (await enrollments.hasSyncedEnrollments(userId)) return

      const latest = await sync.fetchEnrollments(userId)

      // Conditional insert: an explicit refresh or admin-accepted decision may
      // have initialized the student while the Sigarra fetch was in flight.
      // Those decisions win over the first-visit backfill. An empty Sigarra
      // answer still initializes the student as having an empty schedule (no
      // rows written), so a student with no classes does not wait on Sigarra
      // on every visit; the manual refresh can resync later if needed.
      const result = await enrollments.fillForUserIfEmpty(userId, latest)
      if (result.kind === 'missing-classes') {
        log.warn(
          `Auto schedule sync for user ${userId} found ${result.missing.length} class(es) missing from the catalog; enrollments left untouched`,
        )
      }
    } catch (error) {
      log.warn(`Auto schedule sync failed for user ${userId}: ${messageOf(error)}`)
    }
  }

  return (userId) => {
    const pending = inFlight.get(userId)
    if (pending) return pending

    const promise = syncOnce(userId).finally(() => {
      if (inFlight.get(userId) === promise) inFlight.delete(userId)
    })
    inFlight.set(userId, promise)
    return promise
  }
}
