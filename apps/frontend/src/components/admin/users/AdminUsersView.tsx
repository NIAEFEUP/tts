import { useContext, useEffect, useState } from 'react'
import SessionContext from '../../../contexts/SessionContext'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'
import useAdminUsers from '../../../hooks/admin/useAdminUsers'
import type { AdminRole, AdminUser } from '../../../api/services/adminService'
import { Button } from '../../ui/new/button'
import { Input } from '../../ui/new/input'
import { Badge } from '../../ui/new/badge'
import { Spinner } from '../../ui/new/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { AdminPagination } from '../AdminPagination'
import { ADMIN_ROLES, ROLE_BADGE_VARIANTS, ROLE_LABELS } from './userRoles'
import { ChangeRoleDialog } from './ChangeRoleDialog'
import { AdminUserScopesDialog } from './AdminUserScopesDialog'

const PAGE_SIZE = 20
const SEARCH_DEBOUNCE_MS = 350

export const AdminUsersView = () => {
  const { user: currentUser } = useContext(SessionContext)
  const currentUserId = currentUser?.username

  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [pendingRole, setPendingRole] = useState<{ user: AdminUser; toRole: AdminRole } | null>(null)
  const [scopesUser, setScopesUser] = useState<AdminUser | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput])

  const { users, total, totalPages, error, loading, mutate } = useAdminUsers({
    page,
    pageSize: PAGE_SIZE,
    search: debouncedSearch,
  })

  const handleSearchChange = (value: string) => {
    setSearchInput(value)
    setPage(1)
  }

  const handleRoleSelect = (targetUser: AdminUser, nextRole: AdminRole) => {
    if (nextRole === targetUser.role) return
    setPendingRole({ user: targetUser, toRole: nextRole })
  }

  return (
    <div className="flex flex-col gap-y-4 p-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold">Utilizadores</h1>
        <p className="text-base text-muted-foreground">
          Gerir funções e escopos de administração dos utilizadores existentes.
        </p>
      </div>

      <div className="max-w-md">
        <Input
          size="sm"
          value={searchInput}
          onChange={(event) => handleSearchChange(event.target.value)}
          placeholder="Pesquisar por nome, NMEC ou email"
          aria-label="Pesquisar utilizadores"
        />
      </div>

      {loading && (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Spinner size="sm" /> A carregar utilizadores…
        </p>
      )}

      {error && users.length === 0 && !loading && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error"
        >
          <span>{error.message || 'Erro ao carregar os utilizadores.'}</span>
          <Button variant="outline" size="sm" onClick={() => mutate()}>
            Tentar novamente
          </Button>
        </div>
      )}

      {!loading && !error && users.length === 0 && (
        <p className="rounded-xl border border-border px-4 py-6 text-center text-sm text-muted-foreground">
          {debouncedSearch.trim()
            ? `Nenhum utilizador encontrado para "${debouncedSearch.trim()}".`
            : 'Nenhum utilizador encontrado.'}
        </p>
      )}

      {users.length > 0 && (
        <>
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error"
            >
              <span>{error.message || 'Erro ao atualizar os utilizadores.'}</span>
              <Button variant="outline" size="sm" onClick={() => mutate()}>
                Tentar novamente
              </Button>
            </div>
          )}

          <div className="rounded-xl border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>NMEC</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Função</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((targetUser) => {
                  const isOwnRow = targetUser.id === currentUserId
                  return (
                    <TableRow key={targetUser.id}>
                      <TableCell className="font-medium">{targetUser.name}</TableCell>
                      <TableCell>{targetUser.id}</TableCell>
                      <TableCell>{targetUser.email ?? '—'}</TableCell>
                      <TableCell>
                        <Badge size="sm" variant={ROLE_BADGE_VARIANTS[targetUser.role]}>
                          {ROLE_LABELS[targetUser.role]}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <select
                            aria-label={`Alterar função de ${targetUser.name}`}
                            value={targetUser.role}
                            disabled={isOwnRow}
                            title={isOwnRow ? 'Não é possível alterar a sua própria função.' : undefined}
                            onChange={(event) => handleRoleSelect(targetUser, event.target.value as AdminRole)}
                            className="h-8 rounded-lg border border-border bg-background px-2 text-sm shadow-xs outline-none transition focus-visible:border-accent focus-visible:ring-(length:--ring-width) ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {ADMIN_ROLES.map((role) => (
                              <option key={role} value={role}>
                                {ROLE_LABELS[role]}
                              </option>
                            ))}
                          </select>
                          <Button variant="outline" size="sm" onClick={() => setScopesUser(targetUser)}>
                            Gerir escopos
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-center text-xs text-muted-foreground">
              {total} {total === 1 ? 'utilizador' : 'utilizadores'}
            </p>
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
        </>
      )}

      <ChangeRoleDialog pending={pendingRole} onClose={() => setPendingRole(null)} onChanged={() => mutate()} />
      <AdminUserScopesDialog user={scopesUser} onClose={() => setScopesUser(null)} />
    </div>
  )
}
