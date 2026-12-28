import { useContext, useState } from 'react'
import { useSWRConfig } from 'swr'
import type {
  AdminEnrollmentState,
  AdminEnrollmentStatus,
  AdminExchangeAction,
  AdminExchangeState,
} from '../../../../api/services/adminService'
import adminService from '../../../../api/services/adminService'
import { AdminRequestType } from '../../../../utils/exchange'
import { isAdminEnrollmentKey } from '../../../../utils/admin/enrollments'
import { isAdminExchangeKey } from '../../../../utils/admin/exchanges'
import { mailtoStringBuilder } from '../../../../utils/mail'
import { Button } from '../../../ui/new/button'
import { CardFooter } from '../../../ui/card'
import { Separator } from '../../../ui/separator'
import { toast } from '../../../ui/new/toaster'
import { AdminSendEmail } from '../AdminSendEmail'
import { TreatExchangeButton } from './TreatExchangeButton'
import SessionContext from '../../../../contexts/SessionContext'
import type { AdminExchangeCycleStatus } from '../../../../api/services/adminExchangeView'

type CourseInfo = {
  id: number
  acronym: string
}

export type AdminStateUpdate = {
  adminState: AdminExchangeState
  cycleStatus?: AdminExchangeCycleStatus
  lastValidatedAt?: string | null
}

export type AdminEnrollmentStateUpdate = {
  status: AdminEnrollmentStatus
  adminState: AdminEnrollmentState
}

type Props = {
  nmecs: Array<string>
  exchangeMessage: string
  requestType: AdminRequestType
  requestId: string | number
  cycleId?: string | null
  showTreatButton?: boolean
  canDecide?: boolean
  /** Blocks only Accept, e.g. when the preview is incomplete. */
  canAccept?: boolean
  canEmail?: boolean
  onStateChange?: (update: AdminStateUpdate) => void
  onEnrollmentStateChange?: (update: AdminEnrollmentStateUpdate) => void
  courseId: Array<number>
  courseInfo?: Array<CourseInfo>
}

type DecisionOutcome =
  | { kind: 'exchange'; update: AdminStateUpdate }
  | { kind: 'enrollment'; update: AdminEnrollmentStateUpdate }

const decideRequest = async (
  requestType: AdminRequestType,
  action: AdminExchangeAction,
  id: string,
  cycleId?: string | null,
): Promise<DecisionOutcome> => {
  if (requestType === AdminRequestType.ENROLLMENT) {
    if (action === 'awaiting-information') throw new Error('Ação não suportada em pedidos de inscrição.')
    const request =
      action === 'accept'
        ? await adminService.acceptEnrollmentRequest(id)
        : await adminService.rejectEnrollmentRequest(id)
    return { kind: 'enrollment', update: { status: request.status, adminState: request.adminState } }
  }

  if (!cycleId) throw new Error('A troca não tem um ciclo revisto. Atualize a página e tente novamente.')
  const cycle = await adminService.decideExchange(id, action, cycleId)
  return {
    kind: 'exchange',
    update: {
      adminState: cycle.adminState,
      cycleStatus: cycle.status,
      lastValidatedAt: cycle.lastValidatedAt,
    },
  }
}

const buildDecisionEmail = (
  accepted: boolean,
  nmecs: Array<string>,
  exchangeMessage: string,
  requestType: AdminRequestType,
  senderName: string,
) => {
  const [greeting, ...rest] = exchangeMessage.split('%0D%0A%0D%0A')
  const bodyRest = rest.join('%0D%0A%0D%0A')
  const sentence = accepted ? 'foi efetuado.' : 'não pode ser efetuado por .'
  const footer = `%0D%0A%0D%0A%3E ${bodyRest}%0D%0A%0D%0ACmpts,%0D%0A${senderName}%0D%0A(pela comissão de inscrição em turmas)`

  if (requestType === AdminRequestType.DIRECT_EXCHANGE) {
    return `${mailtoStringBuilder(nmecs)}?subject=Pedido de Troca de Turmas&cc=inscricoes.turmas.leic@fe.up.pt&body=${greeting}%0D%0A%0D%0AO pedido de troca de turmas ${sentence}${footer}`
  }
  if (requestType === AdminRequestType.ENROLLMENT) {
    return `${mailtoStringBuilder(nmecs)}?subject=Pedido de Alocação de Turmas&cc=inscricoes.turmas.leic@fe.up.pt&body=${greeting}%0D%0A%0D%0AO pedido de alocação de turmas ${sentence}${footer}`
  }
  return `${mailtoStringBuilder(nmecs)}?subject=Pedido de Alteração de Turmas&cc=inscricoes.turmas.leic@fe.up.pt&body=${greeting}%0D%0A%0D%0AO pedido de alteração de turmas ${sentence}${footer}`
}

export const AdminRequestCardFooter = ({
  nmecs,
  exchangeMessage,
  requestType,
  requestId,
  cycleId,
  showTreatButton = true,
  canDecide = true,
  canAccept = true,
  canEmail = true,
  onStateChange,
  onEnrollmentStateChange,
  courseId,
  courseInfo,
}: Props) => {
  const { user } = useContext(SessionContext)
  const { mutate } = useSWRConfig()
  const [busy, setBusy] = useState<AdminExchangeAction | null>(null)

  const revalidateAdminCaches = () =>
    mutate(requestType === AdminRequestType.ENROLLMENT ? isAdminEnrollmentKey : isAdminExchangeKey, undefined, {
      revalidate: true,
      populateCache: false,
    })

  const runDecision = async (action: AdminExchangeAction) => {
    if (!canDecide || busy !== null) return
    setBusy(action)
    try {
      const outcome = await decideRequest(requestType, action, String(requestId), cycleId)
      if (outcome.kind === 'exchange') onStateChange?.(outcome.update)
      else onEnrollmentStateChange?.(outcome.update)
      if (requestType === AdminRequestType.ENROLLMENT && action === 'accept') {
        // Accepting changes the enrollments, and other cards of the same student preview on top of them.
        for (const nmec of nmecs) void mutate(['v1/students', nmec, 'schedule']).catch((error) => console.error(error))
      }

      if (action === 'accept' || action === 'reject') {
        const link = document.createElement('a')
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.href = buildDecisionEmail(action === 'accept', nmecs, exchangeMessage, requestType, user.name)
        link.click()
      }
    } catch (error) {
      console.error(error)
      toast({
        title:
          action === 'accept'
            ? 'Erro ao aceitar o pedido.'
            : action === 'reject'
              ? 'Erro ao rejeitar o pedido.'
              : 'Erro ao marcar como aguardar informação.',
        description: error instanceof Error ? error.message : undefined,
        variant: 'negative',
      })
    } finally {
      setBusy(null)
      // On failure the card may be stale (e.g. claim-changed, admin-state-final).
      void revalidateAdminCaches().catch((error) => console.error(error))
    }
  }

  return (
    <>
      <Separator className="my-4" />
      <CardFooter className="justify-end gap-4">
        <Button variant="destructive" disabled={!canDecide || busy !== null} onClick={() => runDecision('reject')}>
          Rejeitar
        </Button>

        <Button
          variant="primary"
          disabled={!canDecide || !canAccept || busy !== null}
          onClick={() => runDecision('accept')}
        >
          Marcar como aceite
        </Button>

        {showTreatButton &&
          nmecs.map((nmec) => (
            <TreatExchangeButton
              key={'treat-exchange-button-' + nmec}
              nmec={nmec}
              courseId={courseId}
              courseInfo={courseInfo}
            />
          ))}

        {canEmail ? (
          <AdminSendEmail
            nmec={nmecs}
            requestType={requestType} // <-- Passed in from main branch requirements
            subject={
              requestType === AdminRequestType.DIRECT_EXCHANGE || requestType === AdminRequestType.URGENT_EXCHANGE
                ? 'Pedido de troca de turma'
                : 'Pedido de Inscrição em Unidades Curriculares'
            }
            message={exchangeMessage}
            // The v1 API has no awaiting-information decision for enrollments, so there it only opens the email.
            onClick={
              requestType === AdminRequestType.ENROLLMENT ? undefined : () => runDecision('awaiting-information')
            }
          />
        ) : (
          <Button variant="primary" size="md" disabled title="Disponível quando os detalhes da troca carregarem.">
            Email
          </Button>
        )}
      </CardFooter>
    </>
  )
}
