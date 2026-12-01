import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { UserRepository } from '@/domain/ports/user.repository'

import { isPeriodOpen } from './create-exchange'
import { createMaterialiseCycle } from './materialise-cycle'
import type { MaterialiseCycleFailure, MaterialiseCycleResult } from './materialise-cycle'

export type ClaimOfferFailure = MaterialiseCycleFailure | { kind: 'exchange-period-closed' }

export type ClaimOfferResult = MaterialiseCycleResult | { kind: 'exchange-period-closed' }

/**
 * A student claims an open marketplace offer. Same rule as creating one: the
 * offer's occurrence must have an exchange period open now, so an offer posted
 * inside the window cannot be claimed after it closes. The period gate lives
 * here, not in `materialiseCycle`, because the admin assign flow (#874) is not
 * bound by the student window.
 */
export function createClaimOffer(deps: {
  exchanges: ExchangeRepository
  enrollments: EnrollmentRepository
  users: UserRepository
  periods: ExchangePeriodsRepository
}) {
  const materialiseCycle = createMaterialiseCycle(deps)

  return async function claimOffer(offerId: string, claimerId: string): Promise<ClaimOfferResult> {
    const offer = await deps.exchanges.findById(offerId)

    // Unknown or non-marketplace offers fall through so materialiseCycle answers
    // them; checking their period first would reveal a private URGENT request.
    if (offer?.type === 'MARKETPLACE') {
      const periods = await deps.periods.findByOccurrence(offer.occurrenceId, offer.occurrenceYear)
      if (!isPeriodOpen(periods, Date.now())) return { kind: 'exchange-period-closed' }
    }

    return materialiseCycle({ offerId, secondParticipantId: claimerId, origin: 'MARKETPLACE' })
  }
}
