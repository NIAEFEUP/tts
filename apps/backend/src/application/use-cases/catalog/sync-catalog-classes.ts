import type {
  CatalogClassSource,
  CatalogClassStore,
  CatalogClassWriteCounts,
  CatalogOccurrence,
} from '@/domain/ports/catalog-class-sync'

export type SyncCatalogClassesInput = {
  year: number
  /** Course ids to restrict the sync to; every course when omitted. */
  courseIds?: readonly number[]
}

export type SyncCatalogClassesFailure = {
  occurrence: CatalogOccurrence
  message: string
}

export type SyncCatalogClassesResult = {
  occurrenceCount: number
  /** Occurrences Sigarra answered with no lessons; usually a not-yet-published timetable. */
  emptyOccurrenceIds: number[]
  written: CatalogClassWriteCounts
  failures: SyncCatalogClassesFailure[]
}

const ZERO_COUNTS: CatalogClassWriteCounts = {
  classes: 0,
  slots: 0,
  updatedSlots: 0,
  professors: 0,
  updatedProfessors: 0,
  slotClasses: 0,
  slotProfessors: 0,
  removedSlots: 0,
  removedSlotClasses: 0,
  removedSlotProfessors: 0,
}

/**
 * Fills the local catalog with classes and schedule slots for the occurrences
 * of one academic year. Classes and student state are never deleted: the store
 * only adds or updates catalog rows and prunes stale schedule rows for the
 * classes Sigarra still reports, so a failure midway never removes enrollments,
 * exchanges or sessions and a re-run is safe.
 *
 * A failing occurrence (Sigarra error, malformed payload) is reported and the
 * rest of the year still syncs — the command exits non-zero when any failed.
 */
export function createSyncCatalogClasses({ source, store }: { source: CatalogClassSource; store: CatalogClassStore }) {
  return async function syncCatalogClasses(input: SyncCatalogClassesInput): Promise<SyncCatalogClassesResult> {
    const targets = await store.listOccurrences({ year: input.year, courseIds: input.courseIds })
    const written: CatalogClassWriteCounts = { ...ZERO_COUNTS }
    const emptyOccurrenceIds: number[] = []
    const failures: SyncCatalogClassesFailure[] = []

    for (const occurrence of targets) {
      try {
        const schedule = await source.fetchSchedule(occurrence)
        if (schedule.lessons.length === 0) {
          emptyOccurrenceIds.push(occurrence.id)
          continue
        }

        const counts = await store.applySchedule(occurrence, schedule)
        written.classes += counts.classes
        written.slots += counts.slots
        written.updatedSlots += counts.updatedSlots
        written.professors += counts.professors
        written.updatedProfessors += counts.updatedProfessors
        written.slotClasses += counts.slotClasses
        written.slotProfessors += counts.slotProfessors
        written.removedSlots += counts.removedSlots
        written.removedSlotClasses += counts.removedSlotClasses
        written.removedSlotProfessors += counts.removedSlotProfessors
      } catch (error) {
        failures.push({
          occurrence,
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }

    return { occurrenceCount: targets.length, emptyOccurrenceIds, written, failures }
  }
}
