import type {
  AdminUserRepository,
  UserRoleChangeFilters,
  UserRoleChangePage,
} from '@/domain/ports/admin-user.repository'

export type ListRoleChanges = (userId: string, filters: UserRoleChangeFilters) => Promise<UserRoleChangePage | null>

export function createListRoleChanges(deps: { users: Pick<AdminUserRepository, 'listRoleChanges'> }): ListRoleChanges {
  return (userId, filters) => deps.users.listRoleChanges(userId, filters)
}
