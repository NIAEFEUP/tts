import type { ClassRepository } from '@/domain/ports/class.repository'
import type { EnrollmentRepository, EnrollmentSyncState } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'

/** One participant and the classes they must still hold in Sigarra. */
export type FreshEnrollmentCheck = {
  userId: string
  classIds: readonly number[]
}

/** One class a participant no longer holds in Sigarra. */
export type StaleEnrollment = {
  userId: string
  classId: number
}

/** Why the fresh Sigarra read could not confirm the expected enrollments. */
export type EnrollmentFreshnessFailure =
  | {
      kind: 'exchange-enrollment-stale'
      /** First stale move, kept for callers that only need the reason. */
      userId: string
      classId: number
      /** Every expected class missing from the fresh Sigarra assignments. */
      stale: StaleEnrollment[]
    }
  | { kind: 'schedule-classes-not-found'; userId: string; missing: ScheduleEnrollment[] }
  | { kind: 'sigarra-unavailable'; userId: string }

export type EnrollmentFreshnessResult = { kind: 'ok' } | EnrollmentFreshnessFailure

export type VerifyFreshEnrollments = (checks: readonly FreshEnrollmentCheck[]) => Promise<EnrollmentFreshnessResult>

type OccurrenceKey = { occurrenceId: number; occurrenceYear: number }

const occurrenceKey = ({ occurrenceId, occurrenceYear }: OccurrenceKey) => `${occurrenceId}:${occurrenceYear}`

const isUsableAssignment = (assignment: ScheduleEnrollment): boolean =>
  Number.isInteger(assignment.occurrenceId) &&
  assignment.occurrenceId > 0 &&
  Number.isInteger(assignment.occurrenceYear) &&
  assignment.occurrenceYear > 0 &&
  typeof assignment.className === 'string' &&
  assignment.className.trim() !== ''

/**
 * Checks that each participant still holds the classes a swap expects them to
 * give up, using a fresh Sigarra read rather than the stored enrollments.
 *
 * One Sigarra read is made per participant per action; repeated checks for the
 * same participant are merged. A fresh assignment missing from the local
 * catalog fails the check (`schedule-classes-not-found`) just like a refresh,
 * because its local class id cannot be confirmed. Any fetch failure fails
 * closed (`sigarra-unavailable`).
 *
 * When the fresh assignments are usable, local enrollment rows that differ
 * from that snapshot are repaired through the same conditional
 * `refreshForUser` path as automatic refreshes, so rosters and later actions
 * stop seeing obsolete classes without overwriting newer admin decisions. That
 * repair is best-effort cache maintenance and never changes the verdict.
 *
 * Callers must run this before writing anything and abort on any non-`ok`
 * outcome; the check never retries.
 */
export function createVerifyFreshEnrollments({
  sync,
  classes,
  enrollments,
  log = console,
}: {
  sync: ScheduleSync
  classes: Pick<ClassRepository, 'findByOccurrence'>
  enrollments: Pick<EnrollmentRepository, 'findClassIdsByUserId' | 'getSyncState' | 'refreshForUser'>
  log?: Pick<Console, 'warn'>
}): VerifyFreshEnrollments {
  return async function verifyFreshEnrollments(checks) {
    const requiredByUser = new Map<string, Set<number>>()
    for (const check of checks) {
      let required = requiredByUser.get(check.userId)
      if (!required) {
        required = new Set()
        requiredByUser.set(check.userId, required)
      }
      for (const classId of check.classIds) required.add(classId)
    }

    // Per-action cache: participants in the same occurrence share one catalog
    // read, but a later action never sees an older snapshot.
    const occurrenceClasses = new Map<string, Promise<Map<string, number>>>()
    const loadOccurrence = (occurrence: OccurrenceKey): Promise<Map<string, number>> => {
      const key = occurrenceKey(occurrence)
      const cached = occurrenceClasses.get(key)
      if (cached) return cached
      const loaded = classes
        .findByOccurrence(occurrence.occurrenceId, occurrence.occurrenceYear)
        .then((rows) => new Map(rows.map((row) => [row.name, row.id])))
      occurrenceClasses.set(key, loaded)
      return loaded
    }

    const healCachedEnrollments = async (
      userId: string,
      fresh: ScheduleEnrollment[],
      freshClassIds: ReadonlySet<number>,
      syncState: EnrollmentSyncState,
    ) => {
      try {
        const localClassIds = new Set(await enrollments.findClassIdsByUserId(userId))
        const same =
          localClassIds.size === freshClassIds.size && [...freshClassIds].every((classId) => localClassIds.has(classId))
        if (same) return

        const result = await enrollments.refreshForUser(userId, fresh, syncState.syncedAt)
        if (result.kind === 'missing-classes') {
          log.warn(`Could not repair stale enrollments for user ${userId}: missing local classes`)
        }
      } catch (error) {
        log.warn(`Could not repair stale enrollments for user ${userId}:`, error)
      }
    }

    const stale: StaleEnrollment[] = []
    for (const [userId, required] of requiredByUser) {
      if (required.size === 0) continue

      // Read the local marker before fetching Sigarra: the repair is
      // conditional on it so a newer refresh or admin decision wins.
      let syncState: EnrollmentSyncState | null = null
      try {
        syncState = await enrollments.getSyncState(userId)
      } catch (error) {
        log.warn(`Could not read enrollment sync state for user ${userId}:`, error)
      }

      let fresh: ScheduleEnrollment[]
      try {
        fresh = await sync.fetchEnrollments(userId)
      } catch {
        return { kind: 'sigarra-unavailable', userId }
      }

      // Malformed upstream rows (e.g. `ocorrencia_id: null` coerced to 0) are
      // an unusable Sigarra response, not a catalog mismatch.
      if (!fresh.every(isUsableAssignment)) return { kind: 'sigarra-unavailable', userId }

      const freshClassIds = new Set<number>()
      const missing: ScheduleEnrollment[] = []
      for (const assignment of fresh) {
        const classesByName = await loadOccurrence(assignment)
        const classId = classesByName.get(assignment.className)
        if (classId === undefined) missing.push(assignment)
        else freshClassIds.add(classId)
      }

      if (missing.length > 0) return { kind: 'schedule-classes-not-found', userId, missing }

      if (syncState) await healCachedEnrollments(userId, fresh, freshClassIds, syncState)

      for (const classId of required) {
        if (!freshClassIds.has(classId)) stale.push({ userId, classId })
      }
    }

    if (stale.length > 0) {
      return { kind: 'exchange-enrollment-stale', ...stale[0]!, stale }
    }

    return { kind: 'ok' }
  }
}
