import type { ClassRepository, ClassWithSlots } from '@/domain/ports/class.repository'
import type { ExchangePeriod, ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { OccurrenceRepository, OccurrenceWithUnit } from '@/domain/ports/occurrence.repository'
import { selectRelevantPeriod } from '@/domain/services/select-relevant-period'

export type ExchangeMetadata = {
  occurrence: OccurrenceWithUnit
  classes: ClassWithSlots[]
  period: ExchangePeriod | null
}

/**
 * What an exchange request card renders for one `(id, year)` occurrence: the
 * occurrence, its classes and the relevant exchange period. `null` when the
 * occurrence does not exist; the route maps that to a 404.
 */
export function createGetExchangeMetadata(deps: {
  occurrences: OccurrenceRepository
  classes: ClassRepository
  periods: ExchangePeriodsRepository
}) {
  return async function getExchangeMetadata(occurrenceId: number, year: number): Promise<ExchangeMetadata | null> {
    const occurrence = await deps.occurrences.findById(occurrenceId, year)
    if (!occurrence) return null

    const [classes, periods] = await Promise.all([
      deps.classes.findByOccurrence(occurrenceId, year),
      deps.periods.findByOccurrence(occurrenceId, year),
    ])

    return { occurrence, classes, period: selectRelevantPeriod(periods, Date.now()) }
  }
}
