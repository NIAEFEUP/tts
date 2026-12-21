import { ArchiveBoxIcon, ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import { useContext, useState } from 'react'
import { MoonLoader } from 'react-spinners'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../../../../ui/card'
import { Button } from '../../../../ui/new/button'
import { toast } from '../../../../ui/new/toaster'
import type { MyExchange } from '../../../../../api/services/exchangeService'
import exchangeRequestService from '../../../../../api/services/exchangeRequestService'
import api from '../../../../../api/backend'
import SessionContext from '../../../../../contexts/SessionContext'

const statusLabels = {
  pending: 'Pendente',
  accepted: 'Aceite',
  canceled: 'Cancelado',
}

type Props = {
  exchange: MyExchange
  role: 'sent' | 'received'
  previewed: boolean
  onTogglePreview: () => void
  onHide: () => void
  onChanged?: () => void | Promise<unknown>
}

export const MyExchangeCard = ({ exchange, role, previewed, onTogglePreview, onHide, onChanged }: Props) => {
  const { user } = useContext(SessionContext)
  const [editing, setEditing] = useState(false)
  const [draftMessage, setDraftMessage] = useState(exchange.message ?? '')
  const [saving, setSaving] = useState(false)

  const handleHide = () => {
    onHide()
    toast({
      title: 'Pedido escondido',
      description: 'O pedido foi escondido da lista de pedidos.',
    })
  }

  const myItems = exchange.items.filter((item) => item.userId === user?.username)
  const acceptedByMe = myItems.length > 0 && myItems.every((item) => item.status === 'ACCEPTED')
  const awaitingOthers = acceptedByMe && exchange.status === 'pending'

  const handleCancel = async (
    successTitle = 'Pedido cancelado com sucesso.',
    errorTitle = 'Erro ao cancelar o pedido.',
  ) => {
    setSaving(true)
    try {
      await exchangeRequestService.cancelOffer(exchange.id)
      toast({ title: successTitle })
      await onChanged?.()
    } catch (error) {
      console.error(error)
      toast({ title: errorTitle, variant: 'negative' })
    } finally {
      setSaving(false)
    }
  }

  const handleAccept = async () => {
    setSaving(true)
    try {
      await exchangeRequestService.acceptExchange(exchange.id, exchange.cycleId ?? undefined)
      toast({ title: 'Troca aceite com sucesso.' })
      await onChanged?.()
    } catch (error) {
      console.error(error)
      toast({ title: 'Erro ao aceitar a troca.', variant: 'negative' })
    } finally {
      setSaving(false)
    }
  }

  const handleWithdrawClaim = async () => {
    setSaving(true)
    try {
      await exchangeRequestService.withdrawClaim(exchange.id)
      toast({
        title: exchange.type === 'URGENT' ? 'Recusaste a troca.' : 'Proposta retirada com sucesso.',
      })
      await onChanged?.()
    } catch (error) {
      console.error(error)
      toast({ title: 'Erro ao retirar a proposta.', variant: 'negative' })
    } finally {
      setSaving(false)
    }
  }

  const handleSaveMessage = async () => {
    const message = draftMessage.trim()
    if (!message) return

    setSaving(true)
    try {
      await exchangeRequestService.updateExchangeMessage(exchange.id, message)
      toast({ title: 'Mensagem atualizada com sucesso.' })
      setEditing(false)
      await onChanged?.()
    } catch (error) {
      console.error(error)
      toast({ title: 'Erro ao atualizar a mensagem.', variant: 'negative' })
    } finally {
      setSaving(false)
    }
  }

  const showAccept = exchange.status === 'pending' && Boolean(exchange.cycleId) && !acceptedByMe
  const showCancel = role === 'sent' && exchange.status === 'pending' && exchange.type !== 'URGENT'
  const showDecline = role === 'received' && exchange.type === 'DIRECT' && exchange.status === 'pending'
  const showWithdrawClaim =
    role === 'received' && exchange.type !== 'DIRECT' && exchange.status === 'pending' && Boolean(exchange.cycleId)

  return (
    <Card>
      <CardHeader className="flex flex-row gap-x-3 items-center p-4">
        <img
          className="w-10 h-10 rounded-full shadow-md"
          src={`${api.BACKEND_URL}/v1/students/${encodeURIComponent(exchange.issuerId)}/photo`}
          alt=""
        />
        <div className="flex flex-col w-full">
          <div className="flex flex-row justify-between items-center gap-x-2">
            <CardTitle>{exchange.issuerName}</CardTitle>
            <div className="flex items-center gap-x-1">
              <span className="text-sm">{statusLabels[exchange.status]}</span>
              <Button
                variant="ghost"
                size="sm"
                square
                aria-label={previewed ? 'Esconder do horário' : 'Ver no horário'}
                title={previewed ? 'Esconder do horário' : 'Ver no horário'}
                onClick={onTogglePreview}
              >
                {previewed ? <ChevronUpIcon className="h-5 w-5" /> : <ChevronDownIcon className="h-5 w-5" />}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                square
                aria-label="Esconder pedido"
                title="Esconder pedido"
                onClick={handleHide}
              >
                <ArchiveBoxIcon className="h-5 w-5" />
              </Button>
            </div>
          </div>
          <CardDescription>
            {exchange.issuerId} · {new Date(exchange.createdAt).toLocaleDateString('pt-PT')}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="flex flex-col gap-y-2">
          {exchange.moves.map((move, index) => (
            <div key={`${move.userId}-${move.course}-${index}`} className="text-sm">
              {exchange.moves.length > 1 && <span className="font-medium">{move.userName}: </span>}
              <span className="font-medium">{move.course}</span>
              {move.courseName && <span> — {move.courseName}</span>}
              <span>
                : {move.fromClass} → {move.toClass}
              </span>
            </div>
          ))}
          {exchange.type === 'URGENT' && role === 'sent' && exchange.offerStatus === 'OPEN' ? (
            editing ? (
              <div className="flex flex-col gap-2 pt-2">
                <textarea
                  className="w-full border rounded-md p-2"
                  rows={3}
                  value={draftMessage}
                  onChange={(event) => setDraftMessage(event.target.value)}
                />
                <div className="flex gap-2">
                  <Button size="sm" disabled={saving || draftMessage.trim() === ''} onClick={handleSaveMessage}>
                    {saving ? <MoonLoader size={16} /> : 'Guardar'}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={() => {
                      setDraftMessage(exchange.message ?? '')
                      setEditing(false)
                    }}
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2 pt-2">
                <p className="flex-1">{exchange.message}</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDraftMessage(exchange.message ?? '')
                    setEditing(true)
                  }}
                >
                  Editar
                </Button>
              </div>
            )
          ) : (
            exchange.message && <p className="pt-2">{exchange.message}</p>
          )}
        </div>
      </CardContent>
      {(showCancel || showDecline || showWithdrawClaim || showAccept || awaitingOthers) && (
        <CardFooter className="px-4 pb-4">
          {awaitingOthers && (
            <p className="text-sm text-muted-foreground">Aceite. A aguardar os outros participantes.</p>
          )}
          {showCancel && (
            <Button variant="destructive" size="sm" disabled={saving} onClick={() => handleCancel()}>
              {saving ? <MoonLoader size={16} /> : 'Cancelar'}
            </Button>
          )}
          {showDecline && (
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => handleCancel('Recusaste a troca.', 'Erro ao recusar a troca.')}
            >
              {saving ? <MoonLoader size={16} /> : 'Recusar'}
            </Button>
          )}
          {showWithdrawClaim && (
            <Button variant="outline" size="sm" disabled={saving} onClick={handleWithdrawClaim}>
              {saving ? <MoonLoader size={16} /> : exchange.type === 'URGENT' ? 'Recusar' : 'Retirar proposta'}
            </Button>
          )}
          {showAccept && (
            <Button size="sm" disabled={saving} onClick={handleAccept}>
              {saving ? <MoonLoader size={16} /> : 'Aceitar'}
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  )
}
