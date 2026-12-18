import type { SyncedLesson, SyncedProfessor } from '@/domain/ports/catalog-class-sync'

export type StoredSlot = {
  lessonType: string
  dayOfWeek: number
  startMinute: number
  durationMin: number
  location: string | null
}

export type StoredProfessor = {
  acronym: string | null
  name: string | null
}

/** Whether Sigarra's lesson differs from the row already stored. */
export function slotChanged(stored: StoredSlot, lesson: SyncedLesson): boolean {
  return (
    stored.lessonType !== lesson.lessonType ||
    stored.dayOfWeek !== lesson.dayOfWeek ||
    stored.startMinute !== lesson.startMinute ||
    stored.durationMin !== lesson.durationMin ||
    stored.location !== lesson.location
  )
}

/**
 * The fields worth updating on an existing professor: only the ones still
 * missing. The same professor appears with different `doc_sigla` values across
 * lessons, so overwriting would flip the acronym on every run and make a
 * re-run non-idempotent.
 */
export function professorChanges(
  stored: StoredProfessor,
  professor: SyncedProfessor,
): { acronym?: string; name?: string } | null {
  const changes: { acronym?: string; name?: string } = {}
  if (stored.acronym === null && professor.acronym !== null) changes.acronym = professor.acronym
  if (stored.name === null && professor.name !== null) changes.name = professor.name
  return changes.acronym === undefined && changes.name === undefined ? null : changes
}
