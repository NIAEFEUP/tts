import type { UserRole } from '@/core/auth/user'
import type { Course } from './course.repository'
import type { OccurrenceWithUnit } from './occurrence.repository'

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
  /** Restrict the page to users with any of these roles. */
  roles?: UserRole[]
}

export type AdminUserScopeCounts = {
  courses: number
  occurrences: number
}

export type AdminUserListItem = AdminUser & {
  scopeCounts: AdminUserScopeCounts
}

export type AdminUserPage = {
  users: AdminUserListItem[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export type UserAdminChangeAction = 'GRANT' | 'REVOKE'

export type UserAdminChangeKind = 'ROLE' | 'COURSE_SCOPE' | 'OCCURRENCE_SCOPE'

type UserAdminChangeBase = {
  id: string
  changedBy: { id: string; name: string }
  createdAt: Date
}

type RoleAdminChange = UserAdminChangeBase & {
  kind: 'ROLE'
  fromRole: UserRole
  toRole: UserRole
}

type CourseScopeAdminChange = UserAdminChangeBase & {
  kind: 'COURSE_SCOPE'
  action: UserAdminChangeAction
  courseId: number
}

type OccurrenceScopeAdminChange = UserAdminChangeBase & {
  kind: 'OCCURRENCE_SCOPE'
  action: UserAdminChangeAction
  occurrenceId: number
  occurrenceYear: number
}

/** One append-only `UserAdminChange` row, discriminated by `kind`. */
export type UserAdminChange = RoleAdminChange | CourseScopeAdminChange | OccurrenceScopeAdminChange

type WithTargetUser<T> = T & { user: { id: string; name: string } }

/** A global audit entry: the row plus its target user, since no path implies it. */
export type GlobalUserAdminChange =
  | WithTargetUser<RoleAdminChange>
  | (WithTargetUser<CourseScopeAdminChange> & {
      /** Current catalog course for `courseId`, or null when it no longer exists. */
      course: { id: number; acronym: string; name: string } | null
    })
  | (WithTargetUser<OccurrenceScopeAdminChange> & {
      /** Current catalog course unit for `(occurrenceId, occurrenceYear)`, or null when it no longer exists. */
      occurrence: { id: number; year: number; acronym: string; name: string } | null
    })

export type UserAdminChangeFilters = {
  page: number
  pageSize: number
}

export type GlobalUserAdminChangeFilters = {
  page: number
  pageSize: number
  userId?: string
  changedById?: string
  kind?: UserAdminChangeKind[]
  action?: UserAdminChangeAction
}

export type UserAdminChangePage = {
  changes: UserAdminChange[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export type GlobalUserAdminChangePage = {
  changes: GlobalUserAdminChange[]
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

export type AdminUserScopes = {
  courses: Course[]
  occurrences: OccurrenceWithUnit[]
}

export type UserScopeMutationOutcome =
  | { kind: 'ok' }
  | { kind: 'user-not-found' }
  | { kind: 'actor-not-superuser' }
  | { kind: 'user-not-admin' }
  | { kind: 'course-not-found' }
  | { kind: 'occurrence-not-found' }

export type CourseScopeInput = {
  actorId: string
  targetUserId: string
  courseId: number
}

export type OccurrenceScopeInput = {
  actorId: string
  targetUserId: string
  occurrenceId: number
  occurrenceYear: number
}

export type AdminUserRepository = {
  list(filters: AdminUserFilters): Promise<AdminUserPage>

  /** Whether a user row exists. */
  exists(id: string): Promise<boolean>

  /**
   * Atomically updates the target's role and appends the audit row. The
   * self-change, same-role and last-superuser checks run under the same locks
   * as the update so concurrent demotions cannot leave zero superusers.
   */
  changeRole(input: ChangeUserRoleInput): Promise<ChangeUserRoleOutcome>

  /** Paginated audit trail across role and scope changes, newest first. `null` when the user does not exist. */
  listChanges(userId: string, filters: UserAdminChangeFilters): Promise<UserAdminChangePage | null>

  /** Paginated audit trail across all users, newest first, with target user and actor names. */
  listAllChanges(filters: GlobalUserAdminChangeFilters): Promise<GlobalUserAdminChangePage>

  /**
   * Grants/revokes `AdminCourse` and `AdminOccurrence` rows. Grants require the
   * target to be ADMIN or SUPERUSER (USER -> `user-not-admin`); revokes are
   * idempotent and also clean up rows left on a demoted USER. Each actual
   * change writes a `UserAdminChange` row in the same transaction.
   */
  grantCourseScope(input: CourseScopeInput): Promise<UserScopeMutationOutcome>
  revokeCourseScope(input: CourseScopeInput): Promise<UserScopeMutationOutcome>
  grantOccurrenceScope(input: OccurrenceScopeInput): Promise<UserScopeMutationOutcome>
  revokeOccurrenceScope(input: OccurrenceScopeInput): Promise<UserScopeMutationOutcome>
}
