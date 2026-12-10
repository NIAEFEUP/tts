import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'

export type RefreshScheduleDeps = {
  sync: ScheduleSync
  /** The refresh only replaces rows; the read methods live on the same repository. */
  enrollments: Pick<EnrollmentRepository, 'replaceForUser'>
}

/**
 * `ok` reports the rows actually written, not the rows fetched: Sigarra may
 * return more assignments than exist in the local catalog, and those are a
 * failure (`missing-classes`), never a successful partial refresh.
 */
export type RefreshScheduleResult =
  | { kind: 'ok'; enrollmentCount: number }
  | { kind: 'missing-classes'; missing: ScheduleEnrollment[] }

export function createRefreshSchedule(deps: RefreshScheduleDeps) {
  return async function refreshSchedule(userId: string): Promise<RefreshScheduleResult> {
    const latest = await deps.sync.fetchEnrollments(userId)
    const replaced = await deps.enrollments.replaceForUser(userId, latest)

    if (replaced.kind === 'missing-classes') return replaced
    return { kind: 'ok', enrollmentCount: replaced.written }
  }
}
