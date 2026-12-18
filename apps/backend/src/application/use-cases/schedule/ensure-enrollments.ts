import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'

export type EnsureEnrollmentsResult =
  | { kind: 'initialized' }
  | { kind: 'missing-classes'; missing: ScheduleEnrollment[] }
  | { kind: 'failed'; error: Error }

/** Ensures a student has saved enrollments, syncing them from Sigarra on first visit. */
export type EnsureEnrollments = (userId: string) => Promise<EnsureEnrollmentsResult>

export type EnsureEnrollmentsDeps = {
  sync: ScheduleSync
  enrollments: Pick<EnrollmentRepository, 'hasSyncedEnrollments' | 'fillForUserIfEmpty'>
  log?: Pick<Console, 'warn'>
}

const errorOf = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))

/**
 * First-visit backfill: a student with no `Enrollment` rows is synced from
 * Sigarra and the result saved before the schedule is read, so the exchange
 * page is never empty for someone who was never synced.
 *
 * Read routes keep serving the currently stored state when this fails and
 * retry on the next visit, since nothing was written. Callers that must not
 * proceed on a failed load (admin acceptance) inspect the returned outcome.
 * Concurrent callers for the same student share one fetch, so the schedule and
 * eligible-occurrences requests the exchange page fires in parallel do not hit
 * Sigarra twice.
 */
export function createEnsureEnrollments({
  sync,
  enrollments,
  log = console,
}: EnsureEnrollmentsDeps): EnsureEnrollments {
  const inFlight = new Map<string, Promise<EnsureEnrollmentsResult>>()

  async function syncOnce(userId: string): Promise<EnsureEnrollmentsResult> {
    try {
      // A student with zero rows may still be initialized (accepted drop or a
      // refresh to empty): the marker tells that apart from a first visit.
      if (await enrollments.hasSyncedEnrollments(userId)) return { kind: 'initialized' }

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
        return { kind: 'missing-classes', missing: result.missing }
      }
      return { kind: 'initialized' }
    } catch (error) {
      const failure = errorOf(error)
      log.warn(`Auto schedule sync failed for user ${userId}: ${failure.message}`)
      return { kind: 'failed', error: failure }
    }
  }

  return async (userId) => {
    // A read after an explicit refresh/admin decision must not wait for an
    // older pending auto-fill now that the student is initialized; that older
    // fetch will see the marker and skip its conditional save when it lands.
    if (await enrollments.hasSyncedEnrollments(userId)) return { kind: 'initialized' }

    const pending = inFlight.get(userId)
    if (pending) return pending

    const promise = syncOnce(userId).finally(() => {
      if (inFlight.get(userId) === promise) inFlight.delete(userId)
    })
    inFlight.set(userId, promise)
    return promise
  }
}
