import { useEffect, useState } from 'react'
import adminService, { type AdminRole, type AdminUser } from '../../../api/services/adminService'
import { toast } from '../../ui/new/toaster'
import { Dialog } from '../../ui/new/dialog'
import { Button } from '../../ui/new/button'
import { ROLE_LABELS, roleChangeActionLabel } from './userRoles'

type PendingRoleChange = {
  user: AdminUser
  toRole: AdminRole
}

type Props = {
  pending: PendingRoleChange | null
  onClose: () => void
  onChanged: () => Promise<unknown> | unknown
}

export const ChangeRoleDialog = ({ pending, onClose, onChanged }: Props) => {
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (pending) setError(null)
  }, [pending])

  const handleClose = () => {
    if (changing) return
    setError(null)
    onClose()
  }

  const handleConfirm = async () => {
    if (!pending || changing) return
    setChanging(true)
    setError(null)

    try {
      await adminService.changeUserRole(pending.user.id, pending.toRole)
      try {
        await onChanged()
      } catch {
        // The list view surfaces its own refresh error; the role change itself succeeded.
      }
      toast({
        title: 'Função atualizada.',
        description: `${pending.user.name} passou a ser ${ROLE_LABELS[pending.toRole]}.`,
        variant: 'positive',
      })
      onClose()
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'Erro de rede ao alterar a função.')
    } finally {
      setChanging(false)
    }
  }

  const actionLabel = pending ? roleChangeActionLabel(pending.user.role, pending.toRole) : 'Alterar função'

  return (
    <Dialog
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open) handleClose()
      }}
    >
      <Dialog.Content className="w-full max-w-lg p-5 md:max-w-lg">
        <Dialog.Title>{actionLabel}</Dialog.Title>
        {pending && (
          <Dialog.Description>
            Tem a certeza que deseja alterar a função de <span className="font-semibold">{pending.user.name}</span> (
            {pending.user.id}) de {ROLE_LABELS[pending.user.role]} para {ROLE_LABELS[pending.toRole]}?
          </Dialog.Description>
        )}
        {pending && (
          <div className="mt-2 rounded-xl border border-border bg-background-secondary px-3 py-2 text-sm">
            <span className="font-semibold">{pending.user.name}</span> · {pending.user.id}
            <div className="mt-1 flex items-center gap-2">
              <span>{ROLE_LABELS[pending.user.role]}</span>
              <span aria-hidden="true">→</span>
              <span className="font-semibold">{ROLE_LABELS[pending.toRole]}</span>
            </div>
          </div>
        )}
        {error && (
          <div role="alert" className="mt-3 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
            {error}
          </div>
        )}
        <Dialog.Actions className="mt-4 justify-end">
          <Button variant="outline" onClick={handleClose} disabled={changing}>
            Cancelar
          </Button>
          <Button onClick={handleConfirm} isLoading={changing} disabled={changing}>
            Confirmar
          </Button>
        </Dialog.Actions>
      </Dialog.Content>
    </Dialog>
  )
}
