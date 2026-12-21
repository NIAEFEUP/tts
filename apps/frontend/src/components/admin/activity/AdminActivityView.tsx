import { useEffect, useId, useState } from 'react'
import type { AdminChangeKind } from '../../../api/services/adminService'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'
import useAdminChanges from '../../../hooks/admin/useAdminChanges'
import { Avatar } from '../../ui/new/avatar'
import { Button } from '../../ui/new/button'
import { Spinner } from '../../ui/new/spinner'
import { AdminPagination } from '../AdminPagination'
import { ChangeSummary } from '../changes/ChangeSummary'
import { formatAdminChangeTimestamp } from '../changes/formatAdminChangeTimestamp'

const PAGE_SIZE = 20

const KIND_OPTIONS = [
  { value: 'all', label: 'Todas' },
  { value: 'role', label: 'Funções' },
  { value: 'scopes', label: 'Escopos' },
] as const

const ACTION_OPTIONS = [
  { value: 'all', label: 'Todas' },
  { value: 'GRANT', label: 'Concessões' },
  { value: 'REVOKE', label: 'Revogações' },
] as const

type KindFilter = (typeof KIND_OPTIONS)[number]['value']
type ActionFilter = (typeof ACTION_OPTIONS)[number]['value']

type SegmentedFilterProps<T extends string> = {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}

function SegmentedFilter<T extends string>({ label, value, options, onChange }: SegmentedFilterProps<T>) {
  const labelId = useId()

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span id={labelId} className="px-1 text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={labelId}
        className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-foreground/2 p-1"
      >
        {options.map((option) => {
          const selected = option.value === value
          return (
            <Button
              key={option.value}
              variant={selected ? 'primary' : 'ghost'}
              size="sm"
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className="w-full min-w-0 px-2 text-xs sm:text-sm"
            >
              {option.label}
            </Button>
          )
        })}
      </div>
    </div>
  )
}

export const AdminActivityView = () => {
  const [page, setPage] = useState(1)
  const [kind, setKind] = useState<KindFilter>('all')
  const [action, setAction] = useState<ActionFilter>('all')

  const selectedKinds: AdminChangeKind[] | undefined =
    kind === 'role' ? ['ROLE'] : kind === 'scopes' ? ['COURSE_SCOPE', 'OCCURRENCE_SCOPE'] : undefined
  const selectedAction = kind === 'scopes' && action !== 'all' ? action : undefined
  const hasActiveFilters = kind !== 'all' || action !== 'all'

  const { changes, total, totalPages, hasData, error, loading, isValidating, mutate } = useAdminChanges({
    page,
    pageSize: PAGE_SIZE,
    kind: selectedKinds,
    action: selectedAction,
  })

  const handleKindChange = (nextKind: KindFilter) => {
    if (nextKind === kind) return
    setKind(nextKind)
    if (nextKind !== 'scopes') setAction('all')
    setPage(1)
  }

  const handleActionChange = (nextAction: ActionFilter) => {
    if (nextAction === action) return
    setAction(nextAction)
    setPage(1)
  }

  const clearFilters = () => {
    setKind('all')
    setAction('all')
    setPage(1)
  }

  useEffect(() => {
    if (!loading && !isValidating && !error && hasData && totalPages > 0 && page > totalPages) {
      setPage(totalPages)
    }
  }, [loading, isValidating, error, hasData, page, totalPages])

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Atividade</h1>
        <p className="text-sm text-muted-foreground">Histórico de alterações de funções e escopos.</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SegmentedFilter label="Tipo" value={kind} options={KIND_OPTIONS} onChange={handleKindChange} />
        {kind === 'scopes' && (
          <SegmentedFilter label="Ação" value={action} options={ACTION_OPTIONS} onChange={handleActionChange} />
        )}
      </div>

      <div className="flex items-center justify-between gap-2 px-1">
        <p className="flex items-center gap-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
          {isValidating && hasData && <Spinner size="sm" />}
          {hasActiveFilters ? 'Resultados' : 'Atividade recente'}
        </p>
        {!loading && total > 0 && (
          <span aria-live="polite" className="text-xs tabular-nums text-muted-foreground">
            {total}
          </span>
        )}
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
    </div>
  )
}
