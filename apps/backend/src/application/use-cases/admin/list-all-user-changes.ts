import type {
  AdminUserRepository,
  GlobalUserAdminChangeFilters,
  GlobalUserAdminChangePage,
} from '@/domain/ports/admin-user.repository'

export type ListAllUserChanges = (filters: GlobalUserAdminChangeFilters) => Promise<GlobalUserAdminChangePage>

export function createListAllUserChanges(deps: {
  users: Pick<AdminUserRepository, 'listAllChanges'>
}): ListAllUserChanges {
  return (filters) => deps.users.listAllChanges(filters)
}
