import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'
import type { SyncStudentCourseMetadataResult } from '../students/sync-student-course-metadata'

export type RefreshScheduleDeps = {
  sync: ScheduleSync
  /** The refresh only replaces rows; the read methods live on the same repository. */
  enrollments: Pick<EnrollmentRepository, 'replaceForUser'>
  /**
   * Optional course-metadata refresh. The cache is auxiliary: its failure is
   * logged and never fails the enrollment refresh.
   */
  metadata?: (userId: string) => Promise<SyncStudentCourseMetadataResult>
  log?: Pick<Console, 'warn'>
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
  const log = deps.log ?? console

  return async function refreshSchedule(userId: string): Promise<RefreshScheduleResult> {
    const latest = await deps.sync.fetchEnrollments(userId)
    const replaced = await deps.enrollments.replaceForUser(userId, latest)

    if (replaced.kind === 'missing-classes') return replaced

    if (deps.metadata) {
      try {
        const metadata = await deps.metadata(userId)
        if (metadata.kind === 'unavailable') {
          log.warn(`Course metadata refresh for user ${userId} was unavailable; existing cache kept`)
        } else if (metadata.unmatched.length > 0) {
          const labels = metadata.unmatched.map((course) => `${course.courseName} (${course.faculty})`).join(', ')
          log.warn(`Course metadata refresh for user ${userId} matched no local course for: ${labels}`)
        }
      } catch (error) {
        log.warn(`Course metadata refresh for user ${userId} failed:`, error)
      }
    }

    return { kind: 'ok', enrollmentCount: replaced.written }
  }
}
