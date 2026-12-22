import type { UserRole } from '@/core/auth/user'
import type {
  AdminUser,
  AdminUserListItem,
  AdminUserScopeCounts,
  UserAdminChange,
  UserAdminChangeAction,
} from '@/domain/ports/admin-user.repository'

export type AdminUserResponse = {
  id: string
  name: string
  email: string | null
  role: UserRole
  createdAt: string
}

export type AdminUserListItemResponse = AdminUserResponse & {
  scopeCounts: AdminUserScopeCounts
}

type UserAdminChangeResponseBase = {
  id: string
  changedBy: { id: string; name: string }
  createdAt: string
}

export type RoleAdminChangeResponse = UserAdminChangeResponseBase & {
  kind: 'ROLE'
  fromRole: UserRole
  toRole: UserRole
}

export type CourseScopeAdminChangeResponse = UserAdminChangeResponseBase & {
  kind: 'COURSE_SCOPE'
  action: UserAdminChangeAction
  courseId: number
}

export type OccurrenceScopeAdminChangeResponse = UserAdminChangeResponseBase & {
  kind: 'OCCURRENCE_SCOPE'
  action: UserAdminChangeAction
  occurrenceId: number
  occurrenceYear: number
}

export type UserAdminChangeResponse =
  | RoleAdminChangeResponse
  | CourseScopeAdminChangeResponse
  | OccurrenceScopeAdminChangeResponse

export function toAdminUserResponse(user: AdminUser): AdminUserResponse {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  }
}

export function toAdminUserListItemResponse(user: AdminUserListItem): AdminUserListItemResponse {
  return {
    ...toAdminUserResponse(user),
    scopeCounts: user.scopeCounts,
  }
}

export function toUserAdminChangeResponse(change: UserAdminChange): UserAdminChangeResponse {
  const base = {
    id: change.id,
    changedBy: change.changedBy,
    createdAt: change.createdAt.toISOString(),
  }

  switch (change.kind) {
    case 'ROLE':
      return { ...base, kind: 'ROLE', fromRole: change.fromRole, toRole: change.toRole }
    case 'COURSE_SCOPE':
      return { ...base, kind: 'COURSE_SCOPE', action: change.action, courseId: change.courseId }
    case 'OCCURRENCE_SCOPE':
      return {
        ...base,
        kind: 'OCCURRENCE_SCOPE',
        action: change.action,
        occurrenceId: change.occurrenceId,
        occurrenceYear: change.occurrenceYear,
      }
  }
}
