import type {
  AdminUserRepository,
  UserAdminChangeFilters,
  UserAdminChangePage,
} from '@/domain/ports/admin-user.repository'

export type ListUserChanges = (userId: string, filters: UserAdminChangeFilters) => Promise<UserAdminChangePage | null>

export function createListUserChanges(deps: { users: Pick<AdminUserRepository, 'listChanges'> }): ListUserChanges {
  return (userId, filters) => deps.users.listChanges(userId, filters)
}
