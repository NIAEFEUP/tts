import type { UserRole } from '@/core/auth/user'

/** A user row as the superuser management endpoints expose it. */
export type AdminUser = {
  id: string // NMEC
  name: string
  email: string | null
  role: UserRole
  createdAt: Date
}

export type AdminUserFilters = {
  page: number
  pageSize: number
  /** Case-insensitive match on NMEC, name or email. */
  search?: string
}

export type AdminUserPage = {
  users: AdminUser[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

/** One append-only `UserRoleChange` row with its actor's display data. */
export type UserRoleChange = {
  id: string
  changedBy: { id: string; name: string }
  fromRole: UserRole
  toRole: UserRole
  createdAt: Date
}

export type UserRoleChangeFilters = {
  page: number
  pageSize: number
}

export type UserRoleChangePage = {
  changes: UserRoleChange[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export type ChangeUserRoleInput = {
  actorId: string
  targetUserId: string
  role: UserRole
}

export type ChangeUserRoleOutcome =
  | { kind: 'ok'; user: AdminUser }
  | { kind: 'user-not-found' }
  | { kind: 'actor-not-superuser' }
  | { kind: 'self-role-change' }
  | { kind: 'same-role' }
  | { kind: 'last-superuser' }

export type AdminUserRepository = {
  list(filters: AdminUserFilters): Promise<AdminUserPage>

  /**
   * Atomically updates the target's role and appends the audit row. The
   * self-change, same-role and last-superuser checks run under the same locks
   * as the update so concurrent demotions cannot leave zero superusers.
   */
  changeRole(input: ChangeUserRoleInput): Promise<ChangeUserRoleOutcome>

  /** Paginated audit trail, newest first. `null` when the user does not exist. */
  listRoleChanges(userId: string, filters: UserRoleChangeFilters): Promise<UserRoleChangePage | null>
}
