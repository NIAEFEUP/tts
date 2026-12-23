import { useCallback, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useSearchParams } from 'react-router-dom'
import SessionContext from '../../../contexts/SessionContext'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'
import useAdminUsers from '../../../hooks/admin/useAdminUsers'
import type { AdminRole, AdminUser } from '../../../api/services/adminService'
import studentInfoService from '../../../api/services/studentInfo'
import { Check, ChevronDown, Search, Settings2, X } from 'lucide-react'
import { Avatar } from '../../ui/new/avatar'
import { Button } from '../../ui/new/button'
import { Input } from '../../ui/new/input'
import { Menu } from '../../ui/new/menu'
import { Badge } from '../../ui/new/badge'
import { Spinner } from '../../ui/new/spinner'
import { Tabs } from '../../ui/new/tabs'
import { AdminPagination } from '../AdminPagination'
import { AdminActivityView } from '../activity/AdminActivityView'
import { getAvatarFallbackName } from '../avatarFallbackName'
import { ADMIN_ROLES, ROLE_BADGE_TEXT_CLASSES, ROLE_BADGE_VARIANTS, ROLE_LABELS } from './userRoles'
import { ChangeRoleDialog } from './ChangeRoleDialog'
import { AdminUserScopesDialog } from './AdminUserScopesDialog'

const PAGE_SIZE = 20
const SEARCH_MIN_LENGTH = 4
const SEARCH_DEBOUNCE_MS = 300
const SHORT_SEARCH_DELAY_MS = 1500
const DEFAULT_ROLES: AdminRole[] = ['ADMIN', 'SUPERUSER']

const parseListPage = (value: string | null) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1
}

type AdminUsersPanelProps = {
  page: number
  setPage: Dispatch<SetStateAction<number>>
  searchInput: string
  debouncedSearch: string
  onSearchChange: (value: string) => void
}

const AdminUsersPanel = ({ page, setPage, searchInput, debouncedSearch, onSearchChange }: AdminUsersPanelProps) => {
  const { user: currentUser } = useContext(SessionContext)
  const currentUserId = currentUser?.username

  const [pendingRole, setPendingRole] = useState<{ user: AdminUser; toRole: AdminRole } | null>(null)
  const [scopesUser, setScopesUser] = useState<AdminUser | null>(null)
  const [scopesKey, setScopesKey] = useState(0)

  const { users, total, totalPages, hasData, error, loading, isValidating, mutate } = useAdminUsers({
    page,
    pageSize: PAGE_SIZE,
    search: debouncedSearch,
    roles: DEFAULT_ROLES,
  })

  // A role change can remove the last row on the current page from the
  // filtered results; move back to the last page that still has results.
  // Only clamp against a finished, successful response so a failed request
  // keeps its error/retry control and cached metadata is not trusted early.
  useEffect(() => {
    if (!loading && !isValidating && !error && hasData && totalPages > 0 && page > totalPages) {
      setPage(totalPages)
    }
  }, [loading, isValidating, error, hasData, page, totalPages])

  const handleSearchChange = (value: string) => {
    onSearchChange(value)
  }

  const trimmedInput = searchInput.trim()
  const debouncedTerm = debouncedSearch.trim()
  const hasQuery = debouncedTerm.length > 0
  const pendingSearch = trimmedInput !== debouncedTerm

  return (
    <>
      <div className="relative">
        <Input.Group size="md">
          <Input.Addon>
            {pendingSearch || loading ? (
              <Spinner size="md" className="text-muted-foreground" />
            ) : (
              <Search size={16} className="text-muted-foreground" />
            )}
          </Input.Addon>
          <Input
            value={searchInput}
            onChange={(event) => handleSearchChange(event.target.value)}
            placeholder="Nome, NMEC ou email"
            aria-label="Pesquisar por nome, NMEC ou email"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            className={
              searchInput
                ? 'pr-10 [&::-webkit-search-cancel-button]:appearance-none'
                : '[&::-webkit-search-cancel-button]:appearance-none'
            }
          />
        </Input.Group>
        {searchInput && (
          <Button
            variant="ghost"
            size="xs"
            square
            onClick={() => handleSearchChange('')}
            aria-label="Limpar pesquisa"
            title="Limpar pesquisa"
            className="absolute top-1/2 right-1 -translate-y-1/2"
          >
            <X size={14} />
          </Button>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 px-1">
        <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
          {hasQuery ? 'Resultados' : 'Admins e superusers'}
        </p>
        {!loading && total > 0 && <span className="text-xs tabular-nums text-muted-foreground">{total}</span>}
      </div>

      {loading && users.length === 0 && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
        >
          <Spinner size="sm" aria-hidden="true" /> A carregar utilizadores…
        </div>
      )}

      {error && users.length === 0 && !loading && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error-strong"
        >
          <span>{error.message || 'Erro ao carregar os utilizadores.'}</span>
          <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={() => mutate()}>
            Tentar novamente
          </Button>
        </div>
      )}

      {!loading && !error && users.length === 0 && (
        <p className="rounded-xl border border-border px-4 py-6 text-center text-sm text-muted-foreground">
          {hasQuery ? `Nenhum utilizador encontrado para “${debouncedTerm}”.` : 'Sem administradores.'}
        </p>
      )}

      {users.length > 0 && (
        <>
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error-strong"
            >
              <span>{error.message || 'Erro ao atualizar os utilizadores.'}</span>
              <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={() => mutate()}>
                Tentar novamente
              </Button>
            </div>
          )}

          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {users.map((targetUser) => {
              const isOwnRow = targetUser.id === currentUserId
              const { courses: courseScopeCount, occurrences: occurrenceScopeCount } = targetUser.scopeCounts
              const scopeCount = courseScopeCount + occurrenceScopeCount
              const scopeSummary = [
                `${courseScopeCount} ${courseScopeCount === 1 ? 'curso' : 'cursos'}`,
                `${occurrenceScopeCount} ${occurrenceScopeCount === 1 ? 'unidade curricular' : 'unidades curriculares'}`,
              ].join(' · ')
              return (
                <li key={targetUser.id} className="flex items-center gap-3 px-3 py-2.5">
                  <Avatar size="sm" className="shrink-0">
                    <Avatar.Image
                      src={studentInfoService.getStudentPictureUrl(targetUser.id)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                    <Avatar.Fallback>{getAvatarFallbackName(targetUser.name)}</Avatar.Fallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{targetUser.name}</p>
                    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="shrink-0 tabular-nums">{targetUser.id}</span>
                      <span className="truncate">{targetUser.email ?? '—'}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Menu>
                      <Menu.Trigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isOwnRow}
                          title={isOwnRow ? 'Não é possível alterar a sua própria função.' : undefined}
                          aria-label={`Alterar função de ${targetUser.name}`}
                          className="h-9 gap-0.5 px-1.5"
                        >
                          <Badge
                            size="xs"
                            variant={ROLE_BADGE_VARIANTS[targetUser.role]}
                            className={ROLE_BADGE_TEXT_CLASSES[targetUser.role]}
                          >
                            {ROLE_LABELS[targetUser.role]}
                          </Badge>
                          <ChevronDown size={14} className="text-muted-foreground" />
                        </Button>
                      </Menu.Trigger>
                      <Menu.Items className="p-1">
                        <Menu.Section>
                          <Menu.Heading>Alterar função</Menu.Heading>
                          {ADMIN_ROLES.map((role) => {
                            const isCurrentRole = role === targetUser.role
                            return (
                              <Menu.Item
                                key={role}
                                disabled={isCurrentRole}
                                onSelect={() => setPendingRole({ user: targetUser, toRole: role })}
                              >
                                <Badge
                                  size="xs"
                                  variant={ROLE_BADGE_VARIANTS[role]}
                                  className={ROLE_BADGE_TEXT_CLASSES[role]}
                                >
                                  {ROLE_LABELS[role]}
                                </Badge>
                                {isCurrentRole && <Check className="ml-auto size-4" />}
                              </Menu.Item>
                            )
                          })}
                        </Menu.Section>
                      </Menu.Items>
                    </Menu>
                    <Button
                      variant="ghost"
                      size="sm"
                      square
                      onClick={() => {
                        setScopesKey((key) => key + 1)
                        setScopesUser(targetUser)
                      }}
                      aria-label={`Gerir escopos de ${targetUser.name}${scopeCount > 0 ? ` (${scopeCount} escopos)` : ''}`}
                      title={scopeCount > 0 ? `Gerir escopos — ${scopeSummary}` : 'Gerir escopos'}
                      className="size-9 text-muted-foreground hover:text-foreground"
                    >
                      <Settings2 size={16} />
                      {scopeCount > 0 && (
                        <span
                          aria-hidden="true"
                          className="bg-primary absolute -top-0.5 -right-0.5 z-10 size-2.5 rounded-[5px]"
                        />
                      )}
                    </Button>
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

      <ChangeRoleDialog pending={pendingRole} onClose={() => setPendingRole(null)} onChanged={() => mutate()} />
      <AdminUserScopesDialog
        key={scopesKey}
        user={scopesUser}
        onClose={() => setScopesUser(null)}
        onChanged={() => mutate()}
      />
    </>
  )
}

export const AdminUsersView = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get('tab') === 'atividade' ? 1 : 0
  const searchParam = searchParams.get('search') ?? ''
  const page = parseListPage(searchParams.get('usersPage'))
  const [searchInput, setSearchInput] = useState(searchParam)
  const [debouncedSearch, setDebouncedSearch] = useState(searchParam)

  useEffect(() => {
    setSearchInput((current) => (current === searchParam ? current : searchParam))
  }, [searchParam])

  const updateUsersParams = useCallback(
    (updates: { search?: string; page?: number }) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          if (updates.search !== undefined) {
            if (updates.search) next.set('search', updates.search)
            else next.delete('search')
          }
          if (updates.page !== undefined) {
            if (updates.page <= 1) next.delete('usersPage')
            else next.set('usersPage', String(updates.page))
          }
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  useEffect(() => {
    const trimmed = searchInput.trim()
    const delay =
      trimmed.length === 0 ? 0 : trimmed.length >= SEARCH_MIN_LENGTH ? SEARCH_DEBOUNCE_MS : SHORT_SEARCH_DELAY_MS
    const timer = setTimeout(() => setDebouncedSearch(searchInput), delay)
    return () => clearTimeout(timer)
  }, [searchInput])

  const handleSearchChange = (value: string) => {
    setSearchInput(value)
    updateUsersParams({ search: value, page: 1 })
  }

  const setListPage: Dispatch<SetStateAction<number>> = (next) => {
    const nextPage = typeof next === 'function' ? next(page) : next
    if (nextPage !== page) updateUsersParams({ page: nextPage })
  }

  const handleTabChange = (index: number) => {
    if (index === activeTab) return
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (index === 1) next.set('tab', 'atividade')
      else next.delete('tab')
      return next
    })
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Utilizadores</h1>
        <p className="text-sm text-muted-foreground">Gerir funções, escopos e atividade.</p>
      </div>

      <Tabs variant="underline" selectedIndex={activeTab} onChange={handleTabChange}>
        <Tabs.Items className="w-full">
          <Tabs.Item className="flex-1">Lista</Tabs.Item>
          <Tabs.Item className="flex-1">Atividade</Tabs.Item>
        </Tabs.Items>
        <Tabs.Panels>
          <Tabs.Panel className="flex flex-col gap-4">
            <AdminUsersPanel
              page={page}
              setPage={setListPage}
              searchInput={searchInput}
              debouncedSearch={debouncedSearch}
              onSearchChange={handleSearchChange}
            />
          </Tabs.Panel>
          <Tabs.Panel className="flex flex-col gap-4">
            <AdminActivityView />
          </Tabs.Panel>
        </Tabs.Panels>
      </Tabs>
    </div>
  )
}
