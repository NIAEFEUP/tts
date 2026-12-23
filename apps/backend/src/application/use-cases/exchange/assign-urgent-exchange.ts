import type { AdminExchangeRepository, AdminUrgentAssignmentFailure } from '@/domain/ports/admin-exchange.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { UserRepository } from '@/domain/ports/user.repository'

import type { VerifyFreshEnrollments } from './enrollment-freshness'
import { createMaterialiseCycle } from './materialise-cycle'
import type { MaterialiseCycleFailure, MaterialiseCycleResult } from './materialise-cycle'

export type AssignUrgentExchangeFailure = AdminUrgentAssignmentFailure | MaterialiseCycleFailure

export type AssignUrgentExchangeResult = MaterialiseCycleResult | AdminUrgentAssignmentFailure

/**
 * An admin assigns an urgent offer to a student. Scope and offer assignability
 * are checked here; the cycle is built only by `createMaterialiseCycle`, with
 * `origin: URGENT`, so admin assignment and a student claim share one writer.
 */
export function createAssignUrgentExchange(deps: {
  adminExchanges: Pick<AdminExchangeRepository, 'resolveUrgentAssignmentTarget'>
  exchanges: ExchangeRepository
  enrollments: EnrollmentRepository
  users: UserRepository
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  const materialiseCycle = createMaterialiseCycle(deps)

  return async function assignUrgentExchange(
    adminUserId: string,
    offerId: string,
    participantId: string,
  ): Promise<AssignUrgentExchangeResult> {
    const target = await deps.adminExchanges.resolveUrgentAssignmentTarget(adminUserId, offerId)
    if (target.kind !== 'ok') return target

    return materialiseCycle({
      offerId,
      secondParticipantId: participantId,
      origin: 'URGENT',
      adminUserId,
    })
  }
}
