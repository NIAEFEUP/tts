import type { Course } from './course.repository'
import type { OccurrenceWithUnit } from './occurrence.repository'

/** An occurrence in an admin's scope, labelled with the acronym of its course. */
export type AdminOccurrence = OccurrenceWithUnit & { courseAcronym: string }

/**
 * The repository contract. An empty list is not an error: it means the
 * admin has no scope.
 *
 *   findCoursesByAdmin(userId)      → used by GET /v1/admin/courses
 *   findOccurrencesByAdmin(userId)  → used by GET /v1/admin/occurrences
 */
export type AdminRepository = {
  /**
   * Courses in the admin's effective `AdminCourse` scope, ordered by acronym.
   * A `SUPERUSER` gets every course.
   */
  findCoursesByAdmin(userId: string): Promise<Course[]>

  /** Explicit `AdminCourse` rows only, for the superuser scope editor. */
  findAssignedCoursesByAdmin(userId: string): Promise<Course[]>

  /**
   * Occurrences in the admin's effective scope: direct `AdminOccurrence` rows
   * plus every occurrence of each course in their `AdminCourse` scope, with the
   * course unit's `acronym` and `name` and the `courseAcronym`. Ordered by year
   * (newest first), then id. A `SUPERUSER` gets every occurrence. The join uses
   * both `id` and `year`, since Sigarra reuses ids across years.
   */
  findOccurrencesByAdmin(userId: string): Promise<AdminOccurrence[]>

  /** Explicit `AdminOccurrence` rows only, for the superuser scope editor. */
  findAssignedOccurrencesByAdmin(userId: string): Promise<AdminOccurrence[]>

  /** Whether the user has an `AdminCourse` row for this course (or is a `SUPERUSER`). */
  hasCourseScope(userId: string, courseId: number): Promise<boolean>

  /**
   * Whether the occurrence is in the user's effective scope: an
   * `AdminOccurrence` row, the `AdminCourse` scope of its course, or a
   * `SUPERUSER`.
   */
  hasOccurrenceScope(userId: string, occurrenceId: number, occurrenceYear: number): Promise<boolean>
}
