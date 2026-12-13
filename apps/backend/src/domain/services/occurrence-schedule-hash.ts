import { createHash } from 'node:crypto'

import type { OccurrenceSchedule, SyncedLesson } from '@/domain/ports/catalog-class-sync'

/**
 * Stable projection of one lesson for hashing. Deliberately excludes Sigarra's
 * `aula_id`: re-creating an identical lesson under a new id is not a timetable
 * change, and including it would make the planner prompt users for nothing.
 * `professors.name` is excluded for the same reason — the planner displays the
 * acronym, so a cosmetic rename does not change what a student sees.
 */
function canonicalLesson(lesson: SyncedLesson) {
  return {
    lessonType: lesson.lessonType,
    dayOfWeek: lesson.dayOfWeek,
    startMinute: lesson.startMinute,
    durationMin: lesson.durationMin,
    location: lesson.location,
    classNames: [...new Set(lesson.classNames)].sort(),
    professors: lesson.professors
      .map(({ id, acronym }) => ({ id, acronym }))
      .sort((first, second) => first.id - second.id),
  }
}

const compareKeys = (first: string, second: string) => (first < second ? -1 : first > second ? 1 : 0)

/**
 * Content hash of an occurrence's weekly timetable.
 *
 * Stored on `Occurrence.hash` and exposed by `GET /v1/occurrences/hashes`, so
 * the planner can tell whether its locally cached classes are still valid.
 * The value is deterministic for the same set of lessons regardless of the
 * order Sigarra returned them in; changing a slot field, a class name, or a
 * professor's id/acronym changes it.
 */
export function occurrenceScheduleHash(schedule: OccurrenceSchedule): string {
  const lessons = schedule.lessons
    .map((lesson) => {
      const canonical = canonicalLesson(lesson)
      return { canonical, key: JSON.stringify(canonical) }
    })
    .sort((first, second) => compareKeys(first.key, second.key))
    .map(({ canonical }) => canonical)

  return createHash('sha256').update(JSON.stringify(lessons)).digest('hex')
}
