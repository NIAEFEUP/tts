import type { AdminUser, UserRoleChange } from '@/domain/ports/admin-user.repository'

export type AdminUserResponse = {
  id: string
  name: string
  email: string | null
  role: AdminUser['role']
  createdAt: string
}

export type UserRoleChangeResponse = {
  id: string
  changedBy: { id: string; name: string }
  fromRole: UserRoleChange['fromRole']
  toRole: UserRoleChange['toRole']
  createdAt: string
}

export function toAdminUserResponse(user: AdminUser): AdminUserResponse {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  }
}

export function toUserRoleChangeResponse(change: UserRoleChange): UserRoleChangeResponse {
  return {
    id: change.id,
    changedBy: change.changedBy,
    fromRole: change.fromRole,
    toRole: change.toRole,
    createdAt: change.createdAt.toISOString(),
  }
}
