import type { AdminRepository } from '@/domain/ports/admin.repository'
import type { AdminUserRepository, AdminUserScopes } from '@/domain/ports/admin-user.repository'

export type GetUserScopes = (userId: string) => Promise<AdminUserScopes | null>

/**
 * Loads a user's course and occurrence scopes for the superuser UI. `null`
 * means the user does not exist, so the route can answer 404.
 */
export function createGetUserScopes(deps: {
  users: Pick<AdminUserRepository, 'exists'>
  admins: Pick<AdminRepository, 'findCoursesByAdmin' | 'findOccurrencesByAdmin'>
}): GetUserScopes {
  return async (userId) => {
    if (!(await deps.users.exists(userId))) return null

    const [courses, occurrences] = await Promise.all([
      deps.admins.findCoursesByAdmin(userId),
      deps.admins.findOccurrencesByAdmin(userId),
    ])
    return { courses, occurrences }
  }
}
