import type {
  AdminUserRepository,
  ChangeUserRoleInput,
  ChangeUserRoleOutcome,
} from '@/domain/ports/admin-user.repository'

export type ChangeUserRole = (input: ChangeUserRoleInput) => Promise<ChangeUserRoleOutcome>

/**
 * Changes another user's global role. Self-changes are refused before touching
 * the repository; the remaining rules (same role, last superuser) need the
 * database state and run inside the repository transaction.
 */
export function createChangeUserRole(deps: { users: Pick<AdminUserRepository, 'changeRole'> }): ChangeUserRole {
  return (input) => {
    if (input.actorId === input.targetUserId) return Promise.resolve({ kind: 'self-role-change' })
    return deps.users.changeRole(input)
  }
}
