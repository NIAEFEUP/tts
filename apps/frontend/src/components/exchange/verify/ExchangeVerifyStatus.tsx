import { useState } from 'react'
import { Ban, Check } from 'lucide-react'
import { Button } from '../../ui/new/button'
import { useNavigate } from 'react-router-dom'
import exchangeRequestService from '../../../api/services/exchangeRequestService'
import { toast } from '../../ui/new/toaster'

type Props = {
  verified: boolean
  expired: boolean
  exchange_id?: number | string
  refreshStatus: () => Promise<unknown>
}

/**
 * This component shows to the user if the exchange whether or not the request they intended to
 * verify was indeed so.
 */
export const ExchangeVerifyStatus = ({ verified, expired, exchange_id, refreshStatus }: Props) => {
  const navigate = useNavigate()
  const [revalidating, setRevalidating] = useState(false)

  const handleRevalidate = async () => {
    setRevalidating(true)
    try {
      const { valid } = await exchangeRequestService.revalidate(String(exchange_id))
      toast(
        valid
          ? { title: 'Troca revalidada', description: 'A troca continua válida.' }
          : {
              title: 'A troca já não é válida',
              description: 'Alguém já não está na turma que ia trocar, por isso a troca foi cancelada.',
              variant: 'negative',
            },
      )
      await refreshStatus()
    } catch (error) {
      toast({
        title: 'Erro ao revalidar a troca.',
        description: error.message,
        variant: 'negative',
      })
    } finally {
      setRevalidating(false)
    }
  }

  return (
    <div className="my-auto flex flex-col items-center gap-y-2">
      {verified ? (
        <>
          <Check size={100} className="text-green-500" />
          <div className="flex flex-col gap-y-4 items-center">
            <p className="w-1/2 text-center">Verificaste com sucesso que aceitas a troca!</p>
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
              {expired
                ? 'O token desta troca expirou, revalida a tua troca.'
                : 'O token pode estar incorreto ou as trocas associadas a este pedido\
                            foram invalidadas entretanto por outros pedidos feitos por ti ou pelas\
                            outras pessoas envolvidas no pedido!'}
            </p>
            {expired && exchange_id && (
              <Button
                size="md"
                variant="primary"
                className="bg-primary"
                disabled={revalidating}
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
