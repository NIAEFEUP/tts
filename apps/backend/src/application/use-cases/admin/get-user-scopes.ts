import type { AdminRepository } from '@/domain/ports/admin.repository'
import type { AdminUserRepository, AdminUserScopes } from '@/domain/ports/admin-user.repository'

export type GetUserScopes = (userId: string) => Promise<AdminUserScopes | null>

/**
 * Loads the explicit course and occurrence rows assigned to a user for the
 * superuser scope editor. Effective scope derived from a course is not shown
 * as an occurrence assignment, so it can be revised without creating rows.
 * `null` means the user does not exist, so the route can answer 404.
 */
export function createGetUserScopes(deps: {
  users: Pick<AdminUserRepository, 'exists'>
  admins: Pick<AdminRepository, 'findAssignedCoursesByAdmin' | 'findAssignedOccurrencesByAdmin'>
}): GetUserScopes {
  return async (userId) => {
    if (!(await deps.users.exists(userId))) return null

    const [courses, occurrences] = await Promise.all([
      deps.admins.findAssignedCoursesByAdmin(userId),
      deps.admins.findAssignedOccurrencesByAdmin(userId),
    ])
    return { courses, occurrences }
  }
}
