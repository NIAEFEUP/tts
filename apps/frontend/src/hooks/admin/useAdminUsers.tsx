import useSWR from 'swr'
import adminService, { type AdminUserPage } from '../../api/services/adminService'

type AdminUsersOptions = {
  page: number
  pageSize: number
  search?: string
}

/**
 * Paginated existing users for the superuser Utilizadores tab —
 * `GET /v1/admin/users`.
 */
export default ({ page, pageSize, search }: AdminUsersOptions) => {
  const trimmedSearch = search?.trim() ?? ''
  const key = ['v1/admin/users', page, pageSize, trimmedSearch] as const

  const { data, error, mutate, isValidating } = useSWR<AdminUserPage, Error>(
    key,
    () =>
      adminService.listUsers({
        page,
        pageSize,
        search: trimmedSearch || undefined,
      }),
    { shouldRetryOnError: false },
  )

  return {
    users: data?.users ?? [],
    page: data?.page ?? page,
    pageSize: data?.pageSize ?? pageSize,
    total: data?.total ?? 0,
    totalPages: data?.totalPages ?? 1,
    error: error ?? null,
    loading: !data && !error,
    isValidating,
    mutate,
  }
}
