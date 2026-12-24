import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'
import type { SyncStudentCourseMetadataResult } from '../students/sync-student-course-metadata'

/** Below Elysia's 30 s idle timeout, so metadata work cannot reset a saved refresh response. */
export const DEFAULT_METADATA_REFRESH_TIMEOUT_MS = 15_000

export type RefreshScheduleDeps = {
  sync: ScheduleSync
  /** The refresh only replaces rows; the read methods live on the same repository. */
  enrollments: Pick<EnrollmentRepository, 'replaceForUser'>
  /**
   * Optional course-metadata refresh. The cache is auxiliary: its failure or
   * timeout is logged and never fails the enrollment refresh.
   */
  metadata?: (userId: string) => Promise<SyncStudentCourseMetadataResult>
  metadataTimeoutMs?: number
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
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const timeout = new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), deps.metadataTimeoutMs ?? DEFAULT_METADATA_REFRESH_TIMEOUT_MS)
        })
        const metadata = await Promise.race([deps.metadata(userId), timeout])
        if (metadata === 'timeout') {
          log.warn(`Course metadata refresh for user ${userId} timed out; it may still finish and update the cache`)
        } else if (metadata.kind === 'unavailable') {
          log.warn(`Course metadata refresh for user ${userId} was unavailable; existing cache kept`)
        } else if (metadata.unmatched.length > 0) {
          const labels = metadata.unmatched.map((course) => `${course.courseName} (${course.faculty})`).join(', ')
          log.warn(`Course metadata refresh for user ${userId} skipped; no local course matched: ${labels}`)
        }
      } catch (error) {
        log.warn(`Course metadata refresh for user ${userId} failed:`, error)
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    }

    return { kind: 'ok', enrollmentCount: replaced.written }
  }
}
