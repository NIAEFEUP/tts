import useSWR, { mutate as mutateGlobal } from 'swr'
import adminService, {
  type AdminChangeAction,
  type AdminChangeKind,
  type AdminChangePage,
} from '../../api/services/adminService'

type AdminChangesOptions = {
  page: number
  pageSize: number
  userId?: string
  changedById?: string
  kind?: AdminChangeKind[]
  action?: AdminChangeAction
}

/**
 * Clears every cached global activity page so the next visit fetches the
 * current audit trail. Best-effort: a failure never breaks the mutation flow.
 */
export const invalidateAdminActivity = async () => {
  await mutateGlobal((key) => Array.isArray(key) && key[0] === 'v1/admin/changes', undefined, {
    revalidate: false,
  }).catch(() => undefined)
}

/**
 * Paginated global admin audit trail — `GET /v1/admin/changes`.
 * Keeps the previous page visible while the next page or filter set loads.
 */
export default ({ page, pageSize, userId, changedById, kind, action }: AdminChangesOptions) => {
  const kindKey = kind?.join(',') ?? ''
  const key = ['v1/admin/changes', page, pageSize, userId ?? '', changedById ?? '', kindKey, action ?? ''] as const

  const { data, error, mutate, isValidating } = useSWR<AdminChangePage, Error>(
    key,
    () =>
      adminService.listAllChanges({
        page,
        pageSize,
        userId,
        changedById,
        kind,
        action,
      }),
    { shouldRetryOnError: false, keepPreviousData: true },
  )

  return {
    changes: data?.changes ?? [],
    page: data?.page ?? page,
    pageSize: data?.pageSize ?? pageSize,
    total: data?.total ?? 0,
    totalPages: data?.totalPages ?? 1,
    hasData: data !== undefined,
    error: error ?? null,
    loading: !data && !error,
    isValidating,
    mutate,
  }
}
