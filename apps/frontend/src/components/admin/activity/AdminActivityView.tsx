import { useEffect, useState } from 'react'
import { Check, ChevronDown, SlidersHorizontal } from 'lucide-react'
import type { AdminChangeKind } from '../../../api/services/adminService'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'
import useAdminChanges from '../../../hooks/admin/useAdminChanges'
import { Avatar } from '../../ui/new/avatar'
import { Button } from '../../ui/new/button'
import { Menu } from '../../ui/new/menu'
import { Spinner } from '../../ui/new/spinner'
import { AdminPagination } from '../AdminPagination'
import { ChangeSummary } from '../changes/ChangeSummary'
import { formatAdminChangeTimestamp } from '../changes/formatAdminChangeTimestamp'

const PAGE_SIZE = 20

const KIND_FILTERS = [
  { value: 'all', label: 'Todas' },
  { value: 'role', label: 'Funções' },
  { value: 'scopes', label: 'Escopos' },
] as const

type ActivityFilter = (typeof KIND_FILTERS)[number]['value']

const FILTER_TRIGGER_LABELS: Record<ActivityFilter, string> = {
  all: 'Todas as alterações',
  role: 'Funções',
  scopes: 'Escopos',
}

export const AdminActivityView = () => {
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState<ActivityFilter>('all')

  const selectedKinds: AdminChangeKind[] | undefined =
    filter === 'role' ? ['ROLE'] : filter === 'scopes' ? ['COURSE_SCOPE', 'OCCURRENCE_SCOPE'] : undefined
  const hasActiveFilters = filter !== 'all'

  const { changes, total, totalPages, hasData, error, loading, isValidating, mutate } = useAdminChanges({
    page,
    pageSize: PAGE_SIZE,
    kind: selectedKinds,
  })

  const handleFilterChange = (nextFilter: ActivityFilter) => {
    if (nextFilter === filter) return
    setFilter(nextFilter)
    setPage(1)
  }

  const clearFilters = () => {
    setFilter('all')
    setPage(1)
  }

  useEffect(() => {
    if (!loading && !isValidating && !error && hasData && totalPages > 0 && page > totalPages) {
      setPage(totalPages)
    }
  }, [loading, isValidating, error, hasData, page, totalPages])

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="flex items-center gap-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
          {isValidating && hasData && <Spinner size="sm" />}
          {hasActiveFilters ? 'Resultados' : 'Atividade recente'}
        </p>
        <div className="flex items-center gap-2">
          {!loading && total > 0 && (
            <span aria-live="polite" className="text-xs tabular-nums text-muted-foreground">
              {total}
            </span>
          )}
          <Menu>
            <Menu.Trigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5">
                <SlidersHorizontal size={14} className="text-muted-foreground" />
                <span>{FILTER_TRIGGER_LABELS[filter]}</span>
                <ChevronDown size={14} className="text-muted-foreground" />
              </Button>
            </Menu.Trigger>
            <Menu.Items className="p-1">
              <Menu.Section>
                <Menu.Heading>Tipo</Menu.Heading>
                {KIND_FILTERS.map((option) => (
                  <Menu.Item key={option.value} onSelect={() => handleFilterChange(option.value)}>
                    {option.label}
                    {filter === option.value && <Check className="ml-auto size-4" />}
                  </Menu.Item>
                ))}
              </Menu.Section>
            </Menu.Items>
          </Menu>
        </div>
      </div>

      {loading && changes.length === 0 && (
        <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Spinner size="sm" /> A carregar atividade…
        </p>
      )}

      {error && changes.length === 0 && !loading && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error"
        >
          <span>{error.message || 'Erro ao carregar a atividade.'}</span>
          <Button variant="outline" size="sm" onClick={() => mutate()}>
            Tentar novamente
          </Button>
        </div>
      )}

      {!loading && !error && changes.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border px-4 py-6 text-center text-sm text-muted-foreground">
          <p>
            {hasActiveFilters ? 'Nenhuma alteração encontrada com estes filtros.' : 'Ainda não há atividade registada.'}
          </p>
          {hasActiveFilters && (
            <Button variant="outline" size="sm" onClick={clearFilters}>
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
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error"
            >
              <span>{error.message || 'Erro ao atualizar a atividade.'}</span>
              <Button variant="outline" size="sm" onClick={() => mutate()}>
                Tentar novamente
              </Button>
            </div>
          )}

          <ul
            aria-busy={isValidating && hasData}
            className="divide-y divide-border overflow-hidden rounded-xl border border-border"
          >
            {changes.map((change) => (
              <li key={change.id} className="flex min-w-0 items-start gap-3 px-3 py-3">
                <Avatar size="sm" className="shrink-0">
                  <Avatar.Fallback>{change.user.name}</Avatar.Fallback>
                </Avatar>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <p className="min-w-0 truncate text-sm font-medium">{change.user.name}</p>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{change.user.id}</span>
                  </div>
                  <ChangeSummary change={change} />
                  <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                    <span>Por {change.changedBy.name}</span>
                    <span aria-hidden="true">·</span>
                    <time dateTime={change.createdAt}>{formatAdminChangeTimestamp(change.createdAt)}</time>
                  </p>
                </div>
              </li>
            ))}
          </ul>

          {totalPages > 1 && (
            <div className="flex flex-col items-center gap-2">
              <AdminPaginationContext.Provider
                value={{
                  currPage: page,
                  setCurrPage: setPage,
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
