import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { Check, ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import {
  ACTIVITY_LOAD_ERROR_MESSAGE,
  type AdminChangeAction,
  type AdminChangeKind,
} from '../../../api/services/adminService'
import studentInfoService from '../../../api/services/studentInfo'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'
import useAdminChanges from '../../../hooks/admin/useAdminChanges'
import { Avatar } from '../../ui/new/avatar'
import { Button } from '../../ui/new/button'
import { Menu } from '../../ui/new/menu'
import { Spinner } from '../../ui/new/spinner'
import { AdminPagination } from '../AdminPagination'
import { getAvatarFallbackName } from '../avatarFallbackName'
import { ChangeSummary } from '../changes/ChangeSummary'
import { formatAdminChangeTimestamp } from '../changes/formatAdminChangeTimestamp'
import { cn } from '../../../lib/utils'

const PAGE_SIZE = 20

const KIND_FILTERS = [
  { value: 'all', label: 'Todas' },
  { value: 'role', label: 'Funções' },
  { value: 'scopes', label: 'Escopos' },
] as const

const ACTION_FILTERS = [
  { value: 'grant', label: 'Concessões' },
  { value: 'revoke', label: 'Revogações' },
] as const

type ActivityFilter = (typeof KIND_FILTERS)[number]['value'] | (typeof ACTION_FILTERS)[number]['value']

const FILTER_TRIGGER_LABELS: Record<ActivityFilter, string> = {
  all: 'Todas',
  role: 'Funções',
  scopes: 'Escopos',
  grant: 'Concessões',
  revoke: 'Revogações',
}

const REFRESH_INDICATOR_DELAY_MS = 200

const parseFilter = (value: string | null): ActivityFilter =>
  value === 'role' || value === 'scopes' || value === 'grant' || value === 'revoke' ? value : 'all'

const parsePage = (value: string | null) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1
}

function useDelayedFlag(active: boolean, delayMs: number) {
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!active) {
      setShown(false)
      return
    }

    const timer = setTimeout(() => setShown(true), delayMs)
    return () => clearTimeout(timer)
  }, [active, delayMs])

  return active && shown
}

export const AdminActivityView = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const filter = parseFilter(searchParams.get('filter'))
  const page = parsePage(searchParams.get('page'))

  const updateActivityParams = useCallback(
    (updates: { filter?: ActivityFilter; page?: number }) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          if (updates.filter !== undefined) {
            if (updates.filter === 'all') next.delete('filter')
            else next.set('filter', updates.filter)
          }
          if (updates.page !== undefined) {
            if (updates.page <= 1) next.delete('page')
            else next.set('page', String(updates.page))
          }
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const selectedKinds: AdminChangeKind[] | undefined =
    filter === 'role'
      ? ['ROLE']
      : filter === 'scopes' || filter === 'grant' || filter === 'revoke'
        ? ['COURSE_SCOPE', 'OCCURRENCE_SCOPE']
        : undefined
  const selectedAction: AdminChangeAction | undefined =
    filter === 'grant' ? 'GRANT' : filter === 'revoke' ? 'REVOKE' : undefined
  const hasActiveFilters = filter !== 'all'

  const { changes, total, totalPages, hasData, error, loading, isValidating, mutate } = useAdminChanges({
    page,
    pageSize: PAGE_SIZE,
    kind: selectedKinds,
    action: selectedAction,
  })
  const showRefreshing = useDelayedFlag(isValidating && hasData, REFRESH_INDICATOR_DELAY_MS)
  const showCount = !loading && hasData

  const handleFilterChange = (nextFilter: ActivityFilter) => {
    if (nextFilter === filter) return
    updateActivityParams({ filter: nextFilter, page: 1 })
  }

  const clearFilters = () => {
    updateActivityParams({ filter: 'all', page: 1 })
  }

  const handlePageChange: Dispatch<SetStateAction<number>> = (next) => {
    const nextPage = typeof next === 'function' ? next(page) : next
    if (nextPage !== page) updateActivityParams({ page: nextPage })
  }

  useEffect(() => {
    if (!loading && !isValidating && !error && hasData && totalPages > 0 && page > totalPages) {
      updateActivityParams({ page: totalPages })
    }
  }, [loading, isValidating, error, hasData, page, totalPages, updateActivityParams])

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">Alterações</p>
          {showCount && (
            <span aria-live="polite" className="text-xs tabular-nums text-muted-foreground">
              {total}
            </span>
          )}
          <span className="flex size-3 shrink-0 items-center justify-center" aria-hidden="true">
            {showRefreshing && <Spinner size="sm" />}
          </span>
          <span className="sr-only" role="status" aria-live="polite">
            {showRefreshing ? 'A atualizar atividade…' : ''}
          </span>
        </div>
        <Menu>
          <Menu.Trigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-10 gap-1.5 sm:h-8"
              aria-label={`Filtrar atividade: ${FILTER_TRIGGER_LABELS[filter]}`}
            >
              <SlidersHorizontal size={14} className="text-muted-foreground" />
              <span>{FILTER_TRIGGER_LABELS[filter]}</span>
              <ChevronDown size={14} className="text-muted-foreground" />
            </Button>
          </Menu.Trigger>
          <Menu.Items className="p-1">
            <Menu.Section>
              <Menu.Heading>Tipo</Menu.Heading>
              {KIND_FILTERS.map((option) => {
                const selected = filter === option.value
                return (
                  <Menu.Item
                    key={option.value}
                    role="menuitemradio"
                    aria-checked={selected}
                    className="py-2.5 sm:py-1.5"
                    onSelect={() => handleFilterChange(option.value)}
                  >
                    {option.label}
                    {selected && <Check className="ml-auto size-4" aria-hidden="true" />}
                  </Menu.Item>
                )
              })}
            </Menu.Section>
            <Menu.Section>
              <Menu.Heading>Ação em escopos</Menu.Heading>
              {ACTION_FILTERS.map((option) => {
                const selected = filter === option.value
                return (
                  <Menu.Item
                    key={option.value}
                    role="menuitemradio"
                    aria-checked={selected}
                    className="py-2.5 sm:py-1.5"
                    onSelect={() => handleFilterChange(option.value)}
                  >
                    {option.label}
                    {selected && <Check className="ml-auto size-4" aria-hidden="true" />}
                  </Menu.Item>
                )
              })}
            </Menu.Section>
          </Menu.Items>
        </Menu>
      </div>

      {loading && changes.length === 0 && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
        >
          <Spinner size="sm" aria-hidden="true" /> A carregar atividade…
        </div>
      )}

      {error && changes.length === 0 && !loading && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error-strong"
        >
          <span>{error.message || ACTIVITY_LOAD_ERROR_MESSAGE}</span>
          <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={() => mutate()}>
            Tentar novamente
          </Button>
        </div>
      )}

      {!loading && !error && !isValidating && changes.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border px-4 py-6 text-center text-sm text-muted-foreground">
          <p role="status" aria-live="polite">
            {hasActiveFilters ? 'Nenhuma alteração encontrada com estes filtros.' : 'Ainda não há atividade registada.'}
          </p>
          {hasActiveFilters && (
            <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={clearFilters}>
              Limpar filtros
            </Button>
          )}
        </div>
      )}

      {changes.length > 0 && (
        <>
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error-strong"
            >
              <span>
                {error.message === ACTIVITY_LOAD_ERROR_MESSAGE
                  ? 'Erro ao atualizar a atividade.'
                  : error.message || 'Erro ao atualizar a atividade.'}
              </span>
              <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={() => mutate()}>
                Tentar novamente
              </Button>
            </div>
          )}

          <ul
            aria-busy={showRefreshing}
            className={cn(
              'divide-y divide-border overflow-hidden rounded-xl border border-border transition-opacity duration-150 ease-out',
              showRefreshing && 'opacity-60',
            )}
          >
            {changes.map((change) => {
              const formattedTimestamp = formatAdminChangeTimestamp(change.createdAt)
              return (
                <li key={change.id} className="flex min-w-0 items-start gap-3 px-3 py-3">
                  <Avatar size="sm" className="mt-0.5 shrink-0">
                    <Avatar.Image
                      src={studentInfoService.getStudentPictureUrl(change.user.id)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                    <Avatar.Fallback>{getAvatarFallbackName(change.user.name)}</Avatar.Fallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex min-w-0 items-baseline justify-between gap-2">
                      <div className="flex min-w-0 items-baseline gap-x-1.5">
                        <p className="min-w-0 truncate text-sm font-medium" title={change.user.name}>
                          {change.user.name}
                        </p>
                        <span aria-hidden="true" className="shrink-0 text-xs text-muted-foreground">
                          ·
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{change.user.id}</span>
                      </div>
                      <time
                        dateTime={change.createdAt}
                        className="hidden shrink-0 text-xs tabular-nums text-muted-foreground sm:block"
                      >
                        {formattedTimestamp}
                      </time>
                    </div>
                    <ChangeSummary change={change} />
                    <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                      <span>Por {change.changedBy.name}</span>
                      <span aria-hidden="true" className="sm:hidden">
                        ·
                      </span>
                      <time dateTime={change.createdAt} className="tabular-nums sm:hidden">
                        {formattedTimestamp}
                      </time>
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>

          {totalPages > 1 && (
            <div className="flex flex-col items-center gap-2">
              <AdminPaginationContext.Provider
                value={{
                  currPage: page,
                  setCurrPage: handlePageChange,
                  totalPages,
                  setTotalPages: () => {},
                  itemsPerPage: PAGE_SIZE,
                  setItemsPerPage: () => {},
                }}
              >
                <AdminPagination />
              </AdminPaginationContext.Provider>
            </div>
          )}
        </>
      )}
    </>
  )
}
