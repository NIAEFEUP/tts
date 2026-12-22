import type { CourseUnitSemester } from './course-unit.repository'

/**
 * One occurrence targeted by the catalog sync: the place a course unit is
 * taught in an academic year, plus the semester its timetable belongs to.
 */
export type CatalogOccurrence = {
  id: number
  year: number
  courseId: number
  semester: CourseUnitSemester
  /**
   * Sigarra faculty path segment of the occurrence URL, e.g. `feup` or `flup`.
   * Null when the stored URL is unusable, so one bad catalog row fails its own
   * sync instead of aborting the whole run.
   */
  faculty: string | null
}

/** A professor as Sigarra's schedule payload describes it. */
export type SyncedProfessor = {
  /** Sigarra professor code (`doc_codigo`). */
  id: number
  acronym: string | null
  name: string | null
}

/**
 * A weekly lesson of one occurrence, already mapped onto the local model:
 * minutes since midnight and 0 = Sunday.
 */
export type SyncedLesson = {
  /** Sigarra's `aula_id`, reused as the locally stable `ScheduleSlot.id`. */
  id: number
  lessonType: string
  dayOfWeek: number
  startMinute: number
  durationMin: number
  location: string | null
  classNames: string[]
  professors: SyncedProfessor[]
}

/** Everything one occurrence contributes to the local class/schedule catalog. */
export type OccurrenceSchedule = {
  lessons: SyncedLesson[]
}

/**
 * Reads an occurrence's weekly timetable from the source of truth (Sigarra).
 * Implementations may merge several weeks into one representative schedule.
 */
export type CatalogClassSource = {
  fetchSchedule(occurrence: CatalogOccurrence): Promise<OccurrenceSchedule>
}

/**
 * What one `applySchedule` call created. On a re-run every count is zero,
 * which is how the command reports idempotency.
 */
export type CatalogClassWriteCounts = {
  classes: number
  slots: number
  updatedSlots: number
  professors: number
  updatedProfessors: number
  slotClasses: number
  slotProfessors: number
  /** Stale schedule rows removed because Sigarra no longer reports the lesson. */
  removedSlots: number
  removedSlotClasses: number
  removedSlotProfessors: number
}

/**
 * The write side of the catalog: occurrences to visit and the upsert that
 * materialises one occurrence's classes, slots and professors.
 *
 * It never deletes classes, enrollments, exchanges or sessions. It does prune
 * stale schedule rows for the classes Sigarra still reports, so a reschedule
 * cannot accumulate ghost lessons; student state is out of scope and stays
 * untouched.
 */
export type CatalogClassStore = {
  listOccurrences(input: { year: number; courseIds?: readonly number[] }): Promise<CatalogOccurrence[]>
  /**
   * Materialises one occurrence's schedule. When `options.lockedUntil` is
   * supplied, the write is fenced by that sync lease: the transaction verifies
   * ownership before touching any schedule row and fails if the lease was lost.
   */
  applySchedule(
    occurrence: CatalogOccurrence,
    schedule: OccurrenceSchedule,
    options?: { lockedUntil?: Date },
  ): Promise<CatalogClassWriteCounts>
}

/**
 * Freshness state of one occurrence's class/schedule cache (#1069).
 *
 * `classesSyncedAt` is the last successful non-empty sync (the TTL anchor),
 * `classesSyncAttemptedAt` is the last attempt (success, empty or failure) and
 * `classesSyncLockedUntil` is the lease held by an in-flight refresh.
 */
export type CatalogClassSyncState = {
  occurrence: CatalogOccurrence
  classesSyncedAt: Date | null
  classesSyncAttemptedAt: Date | null
  classesSyncLockedUntil: Date | null
  /** The database clock when the state was read; freshness/backoff compare against it. */
  now: Date
}

/**
 * Store used by the lazy class refresh: the CLI's write surface plus the
 * per-occurrence freshness timestamps and the single-flight lease.
 */
export type CatalogClassSyncStore = CatalogClassStore & {
  getSyncState(id: number, year: number): Promise<CatalogClassSyncState | null>
  /**
   * Claims the lease for `leaseMs` using the database clock when free/expired.
   * Returns the lease token when this caller owns it, or null when it is busy.
   */
  claimSync(id: number, year: number, leaseMs: number): Promise<Date | null>
  /**
   * Records a failed/empty attempt with the database clock and clears the lease
   * if this caller still holds it. Returns the stored attempt timestamp, or null
   * when the lease did not match.
   */
  finishSync(id: number, year: number, lockedUntil: Date): Promise<Date | null>
  /** Clears the lease only if this caller still holds it, leaving timestamps untouched. */
  releaseSync(id: number, year: number, lockedUntil: Date): Promise<void>
}
