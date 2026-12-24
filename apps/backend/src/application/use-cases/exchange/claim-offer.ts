import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { UserRepository } from '@/domain/ports/user.repository'

import { isPeriodOpen } from './create-exchange'
import type { VerifyFreshEnrollments } from './enrollment-freshness'
import { createMaterialiseCycle } from './materialise-cycle'
import type { MaterialiseCycleFailure, MaterialiseCycleResult } from './materialise-cycle'

export type ClaimOfferFailure = MaterialiseCycleFailure | { kind: 'exchange-period-closed' }

export type ClaimOfferResult = MaterialiseCycleResult | { kind: 'exchange-period-closed' }

/**
 * A student claims an open marketplace offer. The offer's occurrence must have
 * an exchange period open now, so an offer posted inside the window cannot be
 * claimed after it closes. The period is checked before the offer's state, so
 * once the window closes every claim answers `exchange-period-closed`.
 */
export function createClaimOffer(deps: {
  exchanges: ExchangeRepository
  enrollments: EnrollmentRepository
  users: UserRepository
  periods: ExchangePeriodsRepository
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  const materialiseCycle = createMaterialiseCycle(deps)

  return async function claimOffer(offerId: string, claimerId: string): Promise<ClaimOfferResult> {
    const offer = await deps.exchanges.findById(offerId)

    // Unknown and non-marketplace offers skip the period check and answer
    // not-found from materialiseCycle.
    if (offer?.type === 'MARKETPLACE') {
      const periods = await deps.periods.findByOccurrence(offer.occurrenceId, offer.occurrenceYear)
      if (!isPeriodOpen(periods, Date.now())) return { kind: 'exchange-period-closed' }
    }

    return materialiseCycle({ offerId, secondParticipantId: claimerId, origin: 'MARKETPLACE' })
  }
}
