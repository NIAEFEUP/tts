import { useEffect, useState } from 'react'
import { useSWRConfig } from 'swr'
import type { AdminExchangeMove, AdminExchangeView } from '../../../../api/services/adminExchangeView'
import { canValidateAdminCycle, hasDecidableAdminCycle, isAdminExchangeKey } from '../../../../utils/admin/exchanges'
import { Card, CardContent, CardHeader, CardTitle } from '../../../ui/card'
import { Button } from '../../../ui/new/button'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { Person } from './Person'
import { ExchangeStatus } from './ExchangeStatus'
import { PersonExchanges } from './PersonExchanges'
import { AdminRequestCardFooter } from './AdminRequestCardFooter'
import { RequestDate, RequestLastUpdatedDate } from './RequestDate'
import { listEmailExchanges } from '../../../../utils/mail'
import { AdminRequestType } from '../../../../utils/exchange'
import { ValidateRequestButton } from './ValidateRequestButton'
import type { DirectExchangeValidationResult } from '../../../../hooks/useDirectExchangeValidation'

type Props = {
  exchange: AdminExchangeView
}

type ParticipantMoves = {
  nmec: string
  name: string
  moves: Array<AdminExchangeMove>
}

const groupMovesByParticipant = (moves: Array<AdminExchangeMove>): Array<ParticipantMoves> => {
  const map = new Map<string, ParticipantMoves>()

  for (const move of moves) {
    const existing = map.get(move.userId)
    if (existing) {
      existing.moves.push(move)
    } else {
      map.set(move.userId, { nmec: move.userId, name: move.userName, moves: [move] })
    }
  }

  return Array.from(map.values())
}

export const MultipleStudentExchangeCard = ({ exchange }: Props) => {
  const [open, setOpen] = useState(false)
  const [exchangeState, setExchangeState] = useState(exchange)
  const [justValidated, setJustValidated] = useState<'valid' | 'invalid' | false>(false)
  const { mutate } = useSWRConfig()

  useEffect(() => {
    setExchangeState(exchange)
  }, [exchange])

  const participants = groupMovesByParticipant(exchangeState.moves)
  const uniqueCourses = new Map(
    exchangeState.moves.flatMap((move) => (move.course ? [[move.course.course, move.course] as const] : [])),
  )
  // Without the full cycle detail we cannot know every recipient or move, so
  // keep the fallback card read-only.
  const canDecide = hasDecidableAdminCycle(exchangeState) && !exchangeState.detailUnavailable
  const canValidate = canValidateAdminCycle(exchangeState) && !exchangeState.detailUnavailable

  const handleValidation = (result: DirectExchangeValidationResult) => {
    setExchangeState((prev) => ({
      ...prev,
      lastValidatedAt: result.valid ? result.last_validated : prev.lastValidatedAt,
      adminState: result.cycle?.adminState ?? prev.adminState,
      cycleId: result.cycle?.id ?? prev.cycleId,
      cycleStatus: result.cycle?.status ?? prev.cycleStatus,
    }))
    setJustValidated(result.valid ? 'valid' : 'invalid')
    void mutate(isAdminExchangeKey, undefined, { revalidate: true, populateCache: false })
  }

  return (
    <Card>
      <CardHeader className="flex flex-row justify-between items-start gap-4 py-4 px-9">
        {/* Coluna da esquerda - 30% */}
        <div className="flex flex-col w-1/3 gap-2 relative">
          <div className="flex gap-2 items-center text-left">
            <CardTitle>
              <span className="font-bold">#{exchangeState.id}</span>
            </CardTitle>
            <ExchangeStatus exchange={exchangeState} />
          </div>

          {/* Oculta as datas quando o card está expandido (lógica da main branch) */}
          {!open && (
            <>
              <RequestDate date={exchangeState.createdAt} />
              <RequestLastUpdatedDate date={exchangeState.lastValidatedAt ?? undefined} justValidated={justValidated} />
            </>
          )}
        </div>

        {/* Coluna da direita (Participantes) - 60% */}
        <div className="flex flex-wrap w-2/3 gap-2">
          {!open &&
            participants.map((participant) => (
              <div
                key={'multiple-student-person-' + participant.nmec}
                className="max-w-[45%] truncate whitespace-nowrap"
              >
                <Person name={participant.name} nmec={participant.nmec} />
              </div>
            ))}
        </div>

        {/* Ações (Botão de Validação e Expandir) */}
        <div className="flex gap-2 items-center">
          {!open && justValidated !== 'invalid' && canValidate && (
            <ValidateRequestButton
              id={exchangeState.id}
              cycleId={exchangeState.cycleId}
              onValidation={handleValidation}
            />
          )}

          <Button onClick={() => setOpen((prev) => !prev)} variant="outline">
            {open ? <ChevronUpIcon size={18} strokeWidth={2.5} /> : <ChevronDownIcon size={18} strokeWidth={2.5} />}
          </Button>
        </div>
      </CardHeader>

      <CardContent className={`w-full ${open ? 'pt-0 pb-4 px-9' : 'p-0'}`}>
        {exchangeState.detailUnavailable && (
          <p className="px-9 pb-3 text-sm text-amber-700 dark:text-amber-400" role="status">
            Não foi possível carregar os detalhes completos desta troca. Os dados mostrados vêm da listagem.
          </p>
        )}
        {open && (
          <div className="flex flex-col gap-y-6">
            {participants.map((participant) => (
              <PersonExchanges
                key={'multiple-student-person-exchanges-' + participant.nmec}
                exchanges={participant.moves}
                participant_name={participant.name}
                participant_nmec={participant.nmec}
                showTreatButton={true}
                canEmail={!exchangeState.detailUnavailable}
              />
            ))}
          </div>
        )}
      </CardContent>

      {open && (
        <AdminRequestCardFooter
          nmecs={participants.map((participant) => participant.nmec)}
          exchangeMessage={listEmailExchanges(
            exchangeState.moves.map((option) => ({
              participant_nmec: option.userId,
              participant_name: option.userName,
              goes_from: option.fromClass?.name || 'N/A',
              goes_to: option.toClass?.name || 'N/A',
              course_acronym: option.course?.acronym ?? `#${option.occurrenceId}`,
            })),
          )}
          requestType={AdminRequestType.DIRECT_EXCHANGE}
          requestId={exchangeState.id}
          cycleId={exchangeState.cycleId}
          showTreatButton={false}
          canDecide={canDecide}
          canEmail={!exchangeState.detailUnavailable}
          onStateChange={(update) =>
            setExchangeState((prev) => ({
              ...prev,
              adminState: update.adminState,
              cycleStatus: update.cycleStatus ?? prev.cycleStatus,
              lastValidatedAt: update.lastValidatedAt ?? prev.lastValidatedAt,
            }))
          }
          courseId={Array.from(uniqueCourses.keys())}
          courseInfo={Array.from(uniqueCourses.values()).map((course) => ({
            id: course.course,
            acronym: course.acronym,
          }))}
        />
      )}
    </Card>
  )
}
