import type { EligibleOccurrenceRepository } from '@/domain/ports/eligible-occurrence.repository'
import type { OccurrenceWithUnit } from '@/domain/ports/occurrence.repository'
import type { EnsureEnrollments } from './ensure-enrollments'

export function createGetEligibleOccurrences(deps: {
  eligibleOccurrences: EligibleOccurrenceRepository
  ensureEnrollments?: EnsureEnrollments
}) {
  return async function getEligibleOccurrences(userId: string): Promise<OccurrenceWithUnit[]> {
    await deps.ensureEnrollments?.(userId)
    return deps.eligibleOccurrences.findByUserId(userId)
  }
}
