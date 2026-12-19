import type { AdminUserRepository, UserRoleChange } from '@/domain/ports/admin-user.repository'

export type ListRoleChanges = (userId: string) => Promise<UserRoleChange[] | null>

export function createListRoleChanges(deps: { users: Pick<AdminUserRepository, 'listRoleChanges'> }): ListRoleChanges {
  return (userId) => deps.users.listRoleChanges(userId)
}
