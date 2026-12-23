// Read-side port for the per-(student, course) metadata scraped from Sigarra.
// Routes depend on this interface; the Prisma implementation lives in
// `infrastructure/database/repositories/`.

export type StudentCourseMetadata = {
  courseId: number
  /** Sigarra `fest_id` of the student's enrollment in the course. */
  festId: number
}

/** One cache row to write for a student. */
export type StudentCourseMetadataWrite = {
  courseId: number
  festId: number
}

export type StudentCourseMetadataRepository = {
  /** The metadata of one student in one course, or `null` when none was scraped. */
  find(nmec: string, courseId: number): Promise<StudentCourseMetadata | null>
  /**
   * Replaces every cached `StudentCourseMetadata` row of one student with
   * `rows` in one transaction. Callers pass a non-empty, fully reconciled
   * snapshot; failed, malformed, empty or partially unmatched profiles leave
   * the cache untouched and do not call this method.
   */
  replaceForStudent(nmec: string, rows: readonly StudentCourseMetadataWrite[]): Promise<{ written: number }>
}
