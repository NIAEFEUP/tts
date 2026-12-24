import useSWR, { mutate as mutateGlobal } from 'swr'
import adminService, {
  isActivityAuthorizationError,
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
    revalidate: true,
  }).catch(() => undefined)
}

/**
 * Paginated global admin audit trail — `GET /v1/admin/changes`.
 * Keeps the previous page visible while the next page or filter set loads.
 */
export default ({ page, pageSize, userId, changedById, kind, action }: AdminChangesOptions) => {
  const kindKey = kind?.join(',') ?? ''
  const key = ['v1/admin/changes', page, pageSize, userId ?? '', changedById ?? '', kindKey, action ?? ''] as const
  const queryKey = key.join('\u0000')

  const { data, error, mutate, isValidating } = useSWR<AdminChangePage & { __queryKey: string }, Error>(
    key,
    async () => ({
      ...(await adminService.listAllChanges({
        page,
        pageSize,
        userId,
        changedById,
        kind,
        action,
      })),
      __queryKey: queryKey,
    }),
    { shouldRetryOnError: false, keepPreviousData: true },
  )

  // `keepPreviousData` keeps the last response visible while the next key loads.
  // Once that request fails, only keep data that actually belongs to the failed
  // key; otherwise the list would show the previous filter/page as if it were
  // the current one. Authorization denials always discard displayed audit rows.
  const matchesQuery = data?.__queryKey === queryKey
  const isAuthorizationDenied = isActivityAuthorizationError(error)
  const currentData = isAuthorizationDenied || (error && !matchesQuery) ? undefined : data

  return {
    changes: currentData?.changes ?? [],
    page: currentData?.page ?? page,
    pageSize: currentData?.pageSize ?? pageSize,
    total: currentData?.total ?? 0,
    totalPages: currentData?.totalPages ?? 1,
    hasData: currentData !== undefined,
    error: error ?? null,
    loading: !currentData && !error,
    isValidating,
    mutate,
  }
}
