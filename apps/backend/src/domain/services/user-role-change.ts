import type { UserRole } from '@/core/auth/user'

export type UserRoleChangeRejection = 'actor-not-superuser' | 'self-role-change' | 'same-role' | 'last-superuser'

export type UserRoleChangeEvaluation = { kind: 'allowed' } | { kind: 'rejected'; reason: UserRoleChangeRejection }

/**
 * The pure role-change policy. `superuserCount` must be read under the same
 * transaction lock as the update, since two demotions of different superusers
 * would otherwise both see two superusers and leave none.
 */
export function evaluateUserRoleChange(input: {
  actorId: string
  actorRole: UserRole
  targetUserId: string
  fromRole: UserRole
  toRole: UserRole
  superuserCount: number
}): UserRoleChangeEvaluation {
  if (input.actorRole !== 'SUPERUSER') return { kind: 'rejected', reason: 'actor-not-superuser' }
  if (input.actorId === input.targetUserId) return { kind: 'rejected', reason: 'self-role-change' }
  if (input.fromRole === input.toRole) return { kind: 'rejected', reason: 'same-role' }
  // Defense in depth: the management feature cannot reach this. Changing your
  // own role is already refused, and anyone allowed to change another person's
  // role is another superuser, so at least two superusers exist by then.
  if (input.fromRole === 'SUPERUSER' && input.toRole !== 'SUPERUSER' && input.superuserCount <= 1) {
    return { kind: 'rejected', reason: 'last-superuser' }
  }
  return { kind: 'allowed' }
}
