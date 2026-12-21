import useSWR from 'swr'
import adminService, { type AdminRole, type AdminUserPage } from '../../api/services/adminService'

type AdminUsersOptions = {
  page: number
  pageSize: number
  search?: string
  roles?: AdminRole[]
}

/**
 * Paginated existing users for the superuser Utilizadores tab —
 * `GET /v1/admin/users`. Without a search term the page only lists the given
 * roles (e.g. ADMIN, SUPERUSER), so a large user directory is never loaded or
 * listed by default.
 */
export default ({ page, pageSize, search, roles }: AdminUsersOptions) => {
  const trimmedSearch = search?.trim() ?? ''
  const hasSearch = trimmedSearch.length > 0
  const roleFilter = !hasSearch && roles && roles.length > 0 ? roles : undefined
  const hasCriteria = hasSearch || Boolean(roleFilter)
  const key = hasCriteria ? (['v1/admin/users', page, pageSize, trimmedSearch, roleFilter?.join(',')] as const) : null

  const { data, error, mutate, isValidating } = useSWR<AdminUserPage, Error>(
    key,
    () =>
      adminService.listUsers({
        page,
        pageSize,
        search: trimmedSearch || undefined,
        roles: roleFilter,
      }),
    { shouldRetryOnError: false },
  )

  return {
    users: data?.users ?? [],
    page: data?.page ?? page,
    pageSize: data?.pageSize ?? pageSize,
    total: data?.total ?? 0,
    totalPages: data?.totalPages ?? 1,
    hasData: data !== undefined,
    error: error ?? null,
    loading: hasCriteria && !data && !error,
    isValidating,
    mutate,
  }
}
