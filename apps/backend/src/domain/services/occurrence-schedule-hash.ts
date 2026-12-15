import { createHash } from 'node:crypto'

import type { OccurrenceSchedule, SyncedLesson } from '@/domain/ports/catalog-class-sync'

function canonicalLesson(lesson: SyncedLesson) {
  return {
    lessonType: lesson.lessonType,
    dayOfWeek: lesson.dayOfWeek,
    startMinute: lesson.startMinute,
    durationMin: lesson.durationMin,
    location: lesson.location,
    classNames: [...new Set(lesson.classNames)].sort(),
    professors: lesson.professors.map(({ id, acronym }) => ({ id, acronym })).sort((a, b) => a.id - b.id),
  }
}

/**
 * Deterministic hash of an occurrence's weekly schedule.
 *
 * Ignores Sigarra's lesson id (`aula_id`) and professor names: neither is part
 * of what the planner shows, so they must not trigger an outdated-data prompt.
 * Order-independent for the same lesson set.
 */
export function occurrenceScheduleHash(schedule: OccurrenceSchedule): string {
  const lessons = schedule.lessons.map((lesson) => JSON.stringify(canonicalLesson(lesson))).sort()

  return createHash('sha256').update(JSON.stringify(lessons)).digest('hex')
}
