// Read-side port for a student's course-enrollment metadata scraped from
// Sigarra's profile (`fest_id`). The Sigarra implementation lives in
// `infrastructure/external/`.

export type StudentCourseEnrollment = {
  /** Sigarra `fest_id` of the student's enrollment in the course. */
  festId: number
  /** Sigarra faculty acronym (`inst_sigla`), e.g. `FEUP`. */
  faculty: string
  /** Sigarra course name (`cur_nome`), e.g. `Licenciatura em ...`. */
  courseName: string
}

/** `unavailable` covers upstream errors, timeouts, bad payloads and missing credentials. */
export type StudentCourseMetadataFetchResult =
  | { kind: 'ok'; courses: StudentCourseEnrollment[] }
  | { kind: 'unavailable' }

export type StudentCourseMetadataSource = {
  /** Fetches course enrollment metadata for a normalized (bare-digits) NMEC. */
  fetchCourses(nmec: string): Promise<StudentCourseMetadataFetchResult>
}
