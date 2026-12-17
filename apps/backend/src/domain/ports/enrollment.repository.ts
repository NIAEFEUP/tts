import type { CourseUnitSemester } from './course-unit.repository'
import type { ScheduleEnrollment } from './schedule-sync'

// Read/write contract for the authenticated student's current class assignments.
export type StudentEnrollment = {
  occurrence: {
    id: number
    year: number
    /** 1 = first semester, 2 = second. Lives on the occurrence, not the unit. */
    semester: CourseUnitSemester
    /** Sigarra occurrence page. */
    url: string
    courseUnit: {
      id: number
      acronym: string
      name: string
    }
  }
  class: {
    id: number
    name: string
    vacancies: number | null
    slots: Array<{
      id: number
      lessonType: string
      dayOfWeek: number
      startMinute: number
      durationMin: number
      location: string | null
      professors: Array<{
        id: number
        acronym: string | null
        name: string | null
      }>
    }>
  }
}

/** Outcome of replacing a student's enrollments from an authoritative list. */
export type ReplaceEnrollmentsResult =
  | { kind: 'replaced'; /** Rows written. */ written: number }
  | {
      kind: 'missing-classes'
      /** Assignments with no matching local `Class` row. Nothing was written. */
      missing: ScheduleEnrollment[]
    }

/** Outcome of seeding a student's enrollments only when none are stored yet. */
export type FillEnrollmentsResult =
  | { kind: 'filled'; /** Rows written. */ written: number }
  | { kind: 'not-empty' }
  | {
      kind: 'missing-classes'
      /** Assignments with no matching local `Class` row. Nothing was written. */
      missing: ScheduleEnrollment[]
    }

export type EnrollmentRepository = {
  findByUserId(userId: string): Promise<StudentEnrollment[]>
  /**
   * Whether both students have a class enrolled in the same occurrence, i.e.
   * the same `(id, year)` pair. A student with no enrollments shares nothing.
   */
  sharesOccurrence(userIdA: string, userIdB: string): Promise<boolean>
  /**
   * Whether the student is enrolled in any class of the `(occurrenceId,
   * occurrenceYear)` occurrence. Used to reject an enroll request for an
   * occurrence the student already holds.
   */
  isEnrolledInOccurrence(userId: string, occurrenceId: number, occurrenceYear: number): Promise<boolean>
  /**
   * Whether the student is enrolled in this exact class. Exchange offers
   * require the creator to hold the class they propose to leave.
   */
  isEnrolledInClass(userId: string, classId: number): Promise<boolean>
  /**
   * Replaces every enrollment row of `userId` with `enrollments`.
   *
   * Serialized per user, so two concurrent refreshes cannot merge into a set
   * from neither. If any assignment has no matching local class, nothing is
   * written and the unmatched assignments are returned: a stale catalog must
   * never silently wipe the student's enrollments.
   */
  replaceForUser(userId: string, enrollments: ScheduleEnrollment[]): Promise<ReplaceEnrollmentsResult>
  /**
   * Saves `enrollments` only when the student still has no enrollment rows.
   *
   * Used by first-visit auto-sync, which must not overwrite an explicit refresh
   * or an admin-accepted enrollment that lands while the Sigarra fetch is in
   * flight. The emptiness check and insert share one transaction and lock the
   * user row exclusively, so no enrollment write (including a manual refresh)
   * can interleave between the check and the insert.
   */
  fillForUserIfEmpty(userId: string, enrollments: ScheduleEnrollment[]): Promise<FillEnrollmentsResult>
}
