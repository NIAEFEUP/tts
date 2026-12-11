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
}

/**
 * The write side of the catalog: occurrences to visit and the upsert that
 * materialises one occurrence's classes, slots and professors. It must never
 * delete classes, enrollments, exchanges or sessions — only add or update.
 */
export type CatalogClassStore = {
  listOccurrences(input: { year: number; courseIds?: readonly number[] }): Promise<CatalogOccurrence[]>
  applySchedule(occurrence: CatalogOccurrence, schedule: OccurrenceSchedule): Promise<CatalogClassWriteCounts>
}
