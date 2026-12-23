import type { OccurrenceRepository, TermReadiness } from '@/domain/ports/occurrence.repository'
import type { SettingsRepository } from '@/domain/ports/settings.repository'
import type { ActiveTerm } from '@/domain/value-objects/active-term'
import { createGetActiveTerm } from './active-term'

export type ActiveTermStatus = {
  activeTerm: ActiveTerm
  catalog: TermReadiness & ActiveTerm
}

export type GetActiveTermStatusDeps = {
  settings: SettingsRepository
  occurrences: OccurrenceRepository
}

/**
 * The active term plus the catalog coverage of a term (the active one by
 * default, or the term being previewed in the admin form). Shows whether the
 * catalog has been ingested for the term before switching to it.
 */
export function createGetActiveTermStatus({ settings, occurrences }: GetActiveTermStatusDeps) {
  const getActiveTerm = createGetActiveTerm({ settings })

  return async function getActiveTermStatus(preview?: ActiveTerm): Promise<ActiveTermStatus> {
    const activeTerm = await getActiveTerm()
    const term = preview ?? activeTerm
    const readiness = await occurrences.countForTerm(term.year, term.semester)
    return { activeTerm, catalog: { year: term.year, semester: term.semester, ...readiness } }
  }
}
