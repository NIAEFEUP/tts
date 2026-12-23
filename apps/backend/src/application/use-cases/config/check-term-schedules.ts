import { mapWithConcurrency } from '@/core/utils/concurrency'
import type { CatalogClassSource, CatalogClassStore } from '@/domain/ports/catalog-class-sync'
import type { ActiveTerm } from '@/domain/value-objects/active-term'

export type TermScheduleCheckResult = ActiveTerm & {
  /** Occurrences in the catalog for the term. */
  total: number
  /** Occurrences whose Sigarra calendar has at least one published lesson. */
  withSchedule: number
  /** Occurrences Sigarra answered with no lessons (not published yet). */
  withoutSchedule: number
  /** Occurrences whose calendar request failed (Sigarra error / malformed payload). */
  failed: number
}

export type CheckTermSchedules = (term: ActiveTerm) => Promise<TermScheduleCheckResult>

export type CheckTermSchedulesDeps = {
  source: Pick<CatalogClassSource, 'fetchSchedule'>
  store: Pick<CatalogClassStore, 'listOccurrences'>
  /** Calendar requests in flight; keeps the shared Sigarra account polite. */
  concurrency?: number
}

const DEFAULT_CONCURRENCY = 4

/**
 * Read-only check used by the admin term switch screen. Asks the same Sigarra
 * calendar endpoint the planner uses for each occurrence of the term and
 * reports whether the timetable is already published. It never writes to the
 * catalog or takes the sync leases; those belong to `catalog:sync-classes` and
 * the lazy read refresh.
 */
export function createCheckTermSchedules({
  source,
  store,
  concurrency = DEFAULT_CONCURRENCY,
}: CheckTermSchedulesDeps): CheckTermSchedules {
  return async function checkTermSchedules(term) {
    const occurrences = (await store.listOccurrences({ year: term.year })).filter(
      (occurrence) => occurrence.semester === term.semester,
    )

    const outcomes = await mapWithConcurrency(occurrences, concurrency, async (occurrence) => {
      try {
        return (await source.fetchSchedule(occurrence)).lessons.length > 0 ? 'with' : 'without'
      } catch {
        return 'failed'
      }
    })

    const count = (outcome: string) => outcomes.filter((value) => value === outcome).length
    return {
      year: term.year,
      semester: term.semester,
      total: occurrences.length,
      withSchedule: count('with'),
      withoutSchedule: count('without'),
      failed: count('failed'),
    }
  }
}
