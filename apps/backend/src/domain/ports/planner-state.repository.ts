// Port for the planner state a student keeps across devices (`PlannerState`).
// Routes depend on this interface; the Prisma implementation lives in
// `infrastructure/database/repositories/`.

/**
 * A student's saved planner state for one academic year.
 *
 * `state` is owned by the frontend: the schedule titles, the options and the
 * classes picked in each, in a format the frontend chooses. The backend stores
 * it as an opaque string and never reads it. Avatars are not part of it: the
 * frontend generates them from the titles (Blobatar).
 */
export type PlannerState = {
  /** Academic year, named after the calendar year it starts in (`2026` = 2026/27). */
  year: number
  state: string
  /** Last write. The frontend compares it with its own last write to pick the newer state. */
  updatedAt: Date
}

export type PlannerStateRepository = {
  /** The student's state for `year`, or `null` when none was saved. */
  find(userId: string, year: number): Promise<PlannerState | null>
  /** Creates or replaces the student's state for `year` and returns it with the new `updatedAt`. */
  save(userId: string, year: number, state: string): Promise<PlannerState>
  /** Removes the student's state for `year`. A missing state is not an error. */
  delete(userId: string, year: number): Promise<void>
}
