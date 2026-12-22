/** First month (1-based) of an academic year: 2026/27 starts in August 2026. */
const ACADEMIC_YEAR_START_MONTH = 8

/**
 * The academic year `now` falls in, named after the calendar year it starts
 * in (`2026` = 2026/27). Same rule as the frontend's `getAcademicYear`.
 * Read in UTC, so the boundary can be off by the Lisbon offset (one hour).
 * Pure: no I/O, no clock.
 */
export function academicYearAt(now: number): number {
  const date = new Date(now)
  const month = date.getUTCMonth() + 1
  return month >= ACADEMIC_YEAR_START_MONTH ? date.getUTCFullYear() : date.getUTCFullYear() - 1
}
