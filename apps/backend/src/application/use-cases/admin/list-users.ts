import type { AdminUserFilters, AdminUserPage, AdminUserRepository } from '@/domain/ports/admin-user.repository'

export type ListUsers = (filters: AdminUserFilters) => Promise<AdminUserPage>

export function createListUsers(deps: { users: Pick<AdminUserRepository, 'list'> }): ListUsers {
  return (filters) => deps.users.list(filters)
}
