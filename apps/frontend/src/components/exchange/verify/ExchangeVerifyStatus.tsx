import { useContext, useState } from 'react'
import { Ban, Check, RefreshCw } from 'lucide-react'
import { Button } from '../../ui/new/button'
import { useNavigate } from 'react-router-dom'
import exchangeRequestService from '../../../api/services/exchangeRequestService'
import SessionContext from '../../../contexts/SessionContext'
import { toast } from '../../ui/new/toaster'

type Props = {
  verified: boolean
  expired: boolean
  exchange_id?: string
  cycle_id?: string
}

/**
 * This component shows to the user if the exchange whether or not the request they intended to
 * verify was indeed so.
 *
 * An expired token stays expired, so revalidating moves the page on by itself: a swap that still
 * holds can be confirmed here through the session, and one that does not is already cancelled.
 */
export const ExchangeVerifyStatus = ({ verified, expired, exchange_id, cycle_id }: Props) => {
  const navigate = useNavigate()
  const { signedIn } = useContext(SessionContext)
  const [outcome, setOutcome] = useState<'valid' | 'cancelled' | 'confirmed' | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const submit = async (action: () => Promise<typeof outcome>, errorTitle: string) => {
    setSubmitting(true)
    try {
      setOutcome(await action())
    } catch (error) {
      toast({ title: errorTitle, description: error.message, variant: 'negative' })
    } finally {
      setSubmitting(false)
    }
  }

  const handleRevalidate = () =>
    submit(async () => {
      const { valid } = await exchangeRequestService.revalidate(exchange_id, cycle_id)
      return valid ? 'valid' : 'cancelled'
    }, 'Erro ao revalidar a troca.')

  const handleConfirm = () =>
    submit(async () => {
      await exchangeRequestService.acceptExchange(exchange_id, cycle_id)
      return 'confirmed'
    }, 'Erro ao confirmar a troca.')

  return (
    <div className="my-auto flex flex-col items-center gap-y-2">
      {verified || outcome === 'confirmed' ? (
        <>
          <Check size={100} className="text-green-500" />
          <div className="flex flex-col gap-y-4 items-center">
            <p className="w-1/2 text-center">Verificaste com sucesso que aceitas a troca!</p>
            <Button size="md" variant="primary" className="bg-primary" onClick={() => navigate('/exchange')}>
              Voltar para os pedidos
            </Button>
          </div>
        </>
      ) : outcome === 'valid' ? (
        <>
          <RefreshCw size={100} className="text-primary" />
          <div className="flex flex-col gap-y-4 items-center">
            <p className="w-1/2 text-center">A troca continua válida. Falta só confirmares que a aceitas.</p>
            <Button size="md" variant="primary" className="bg-primary" disabled={submitting} onClick={handleConfirm}>
              Confirmar a troca
            </Button>
          </div>
        </>
      ) : outcome === 'cancelled' ? (
        <>
          <Ban size={100} className="text-red-500" />
          <div className="flex flex-col gap-y-4 items-center">
            <p className="w-1/2 text-center">
              Alguém já não está na turma que ia trocar, por isso a troca foi cancelada.
            </p>
            <Button size="md" variant="primary" className="bg-primary" onClick={() => navigate('/exchange')}>
              Voltar para os pedidos
            </Button>
          </div>
        </>
      ) : (
        <>
          <Ban size={100} className="text-red-500" />
          <div className="flex flex-col items-center gap-y-2">
            <p className="w-1/2 text-center">
              {!expired
                ? 'O token pode estar incorreto ou as trocas associadas a este pedido\
                            foram invalidadas entretanto por outros pedidos feitos por ti ou pelas\
                            outras pessoas envolvidas no pedido!'
                : signedIn
                  ? 'O token desta troca expirou, revalida a tua troca.'
                  : 'O token desta troca expirou. Inicia sessão e volta a abrir a ligação do email para revalidares a troca.'}
            </p>
            {expired && exchange_id && signedIn && (
              <Button
                size="md"
                variant="primary"
                className="bg-primary"
                disabled={submitting}
                onClick={handleRevalidate}
              >
                Revalidar a troca
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
