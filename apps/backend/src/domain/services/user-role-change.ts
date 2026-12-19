import type { UserRole } from '@/core/auth/user'

export type UserRoleChangeRejection = 'self-role-change' | 'same-role' | 'last-superuser'

export type UserRoleChangeEvaluation = { kind: 'allowed' } | { kind: 'rejected'; reason: UserRoleChangeRejection }

/**
 * The pure role-change policy. `superuserCount` must be read under the same
 * transaction lock as the update, since two demotions of different superusers
 * would otherwise both see two superusers and leave none.
 */
export function evaluateUserRoleChange(input: {
  actorId: string
  targetUserId: string
  fromRole: UserRole
  toRole: UserRole
  superuserCount: number
}): UserRoleChangeEvaluation {
  if (input.actorId === input.targetUserId) return { kind: 'rejected', reason: 'self-role-change' }
  if (input.fromRole === input.toRole) return { kind: 'rejected', reason: 'same-role' }
  if (input.fromRole === 'SUPERUSER' && input.toRole !== 'SUPERUSER' && input.superuserCount <= 1) {
    return { kind: 'rejected', reason: 'last-superuser' }
  }
  return { kind: 'allowed' }
}
