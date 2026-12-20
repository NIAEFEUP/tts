import useSWR from 'swr'
import adminService, { type AdminUserScopes } from '../../api/services/adminService'

/**
 * Courses and occurrences scoped to one user —
 * `GET /v1/admin/users/:id/scopes`. A null id skips the request until the
 * scopes dialog is open for a user.
 */
export default (userId: string | null) => {
  const { data, error, mutate, isValidating } = useSWR<AdminUserScopes, Error>(
    userId ? ['v1/admin/users', userId, 'scopes'] : null,
    () => adminService.getUserScopes(userId as string),
    { shouldRetryOnError: false },
  )

  return {
    scopes: data ?? null,
    error: error ?? null,
    loading: Boolean(userId) && !data && !error,
    isValidating,
    mutate,
  }
}
