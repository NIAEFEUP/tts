/**
 * The slice of a schedule slot the clash rule needs. `ScheduleSlot` and the
 * slots nested in a student's enrollment both satisfy it, so the rule never
 * depends on which repository produced the lesson.
 */
export type ConflictSlot = {
  id: number
  lessonType: string
  dayOfWeek: number
  startMinute: number
  durationMin: number
}

/** Where an already-held lesson comes from, so a clash can name the course unit it hits. */
export type HeldLessonOrigin = {
  occurrenceId: number
  occurrenceYear: number
  classId: number
  className: string
}

/** One participant's move to check: the lessons it brings in and the rest of their timetable. */
export type TimetableConflictInput<Taken extends ConflictSlot, Held extends ConflictSlot & HeldLessonOrigin> = {
  userId: string
  /** The occurrence the move belongs to. Lessons of this occurrence are not compared with themselves. */
  occurrenceId: number
  occurrenceYear: number
  /** Lessons of the class the student joins (`toClassId`). */
  taken: readonly Taken[]
  /** Lessons of every other class the student is currently enrolled in. */
  held: readonly Held[]
}

export type TimetableConflict<Taken extends ConflictSlot, Held extends ConflictSlot & HeldLessonOrigin> = {
  userId: string
  taken: Taken
  held: Held
}

const overlaps = (first: ConflictSlot, second: ConflictSlot) =>
  first.dayOfWeek === second.dayOfWeek &&
  first.startMinute < second.startMinute + second.durationMin &&
  second.startMinute < first.startMinute + first.durationMin

/**
 * Finds the lessons the swap would put on top of each other for one
 * participant: the lessons of the class they join against the lessons of every
 * other course unit they hold.
 *
 * Pairs from the move's own occurrence are skipped. That is the same course
 * unit, and its lecture (`T`) is shared by every class, so keeping the lecture
 * and swapping the practical is not a clash the student chooses.
 *
 * Every intersecting pair is reported, lectures (`T`) and optional lessons
 * (`O`) included, and the result is informational: severity (whether a lecture
 * clash counts) is a presentation policy, so this rule never decides whether a
 * swap is valid or should be cancelled.
 */
export function findTimetableConflicts<Taken extends ConflictSlot, Held extends ConflictSlot & HeldLessonOrigin>(
  input: TimetableConflictInput<Taken, Held>,
): Array<TimetableConflict<Taken, Held>> {
  const conflicts: Array<TimetableConflict<Taken, Held>> = []

  for (const taken of input.taken) {
    for (const held of input.held) {
      if (held.occurrenceId === input.occurrenceId && held.occurrenceYear === input.occurrenceYear) continue
      if (!overlaps(taken, held)) continue

      conflicts.push({ userId: input.userId, taken, held })
    }
  }

  return conflicts
}
