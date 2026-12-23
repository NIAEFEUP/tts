import type { AdminExchangeDecision, AdminExchangeRepository } from '@/domain/ports/admin-exchange.repository'

import type { EnrollmentFreshnessFailure, VerifyFreshEnrollments } from './enrollment-freshness'

export type AcceptAdminExchangeResult = AdminExchangeDecision | EnrollmentFreshnessFailure

/**
 * Approves an exchange cycle as an admin. The scoped target is resolved first
 * so the caller's authorization and the cycle's state are checked before any
 * Sigarra read; every move is then verified against fresh Sigarra enrollments
 * before the approval transaction writes.
 */
export function createAcceptAdminExchange(deps: {
  adminExchanges: Pick<AdminExchangeRepository, 'resolveDecisionTarget' | 'acceptForAdmin'>
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  return async function acceptAdminExchange(
    adminUserId: string,
    offerId: string,
    expectedCycleId?: string,
  ): Promise<AcceptAdminExchangeResult> {
    const target = await deps.adminExchanges.resolveDecisionTarget(adminUserId, offerId)
    if (target.kind !== 'ok') return target

    if (expectedCycleId !== undefined && expectedCycleId !== target.cycleId) {
      return { kind: 'cycle-changed', cycleId: target.cycleId }
    }

    const fresh = await deps.verifyFreshEnrollments(
      target.items.map((item) => ({ userId: item.userId, classIds: [item.fromClassId] })),
    )
    if (fresh.kind !== 'ok') return fresh

    return deps.adminExchanges.acceptForAdmin(adminUserId, offerId, expectedCycleId ?? target.cycleId)
  }
}
