import type {
  AdminUserRepository,
  CourseScopeInput,
  UserScopeMutationOutcome,
} from '@/domain/ports/admin-user.repository'

export type SetCourseScope = (input: CourseScopeInput) => Promise<UserScopeMutationOutcome>

export function createGrantCourseScope(deps: { users: Pick<AdminUserRepository, 'grantCourseScope'> }): SetCourseScope {
  return (input) => deps.users.grantCourseScope(input)
}

export function createRevokeCourseScope(deps: {
  users: Pick<AdminUserRepository, 'revokeCourseScope'>
}): SetCourseScope {
  return (input) => deps.users.revokeCourseScope(input)
}
