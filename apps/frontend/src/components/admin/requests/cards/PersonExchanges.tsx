import { ArrowRightIcon } from 'lucide-react'
import type { ClassDescriptor } from '../../../../@types'
import type { AdminExchangeMove } from '../../../../api/services/adminExchangeView'
import { Person } from './Person'
import { AdminPreviewSchedule } from '../AdminPreviewSchedule'
import { AdminSendEmail } from '../AdminSendEmail'
import { Button } from '../../../ui/new/button'
import useStudentsSchedule from '../../../../hooks/admin/useStudentsSchedule'
import { TreatExchangeButton } from './TreatExchangeButton'
import { listEmailExchanges } from '../../../../utils/mail'

type Props = {
  participant_nmec: string
  participant_name: string
  exchanges: Array<AdminExchangeMove>
  showTreatButton?: boolean
  canEmail?: boolean
}

export const PersonExchanges = ({
  exchanges,
  participant_name,
  participant_nmec,
  showTreatButton = false,
  canEmail = true,
}: Props) => {
  const { schedule } = useStudentsSchedule(participant_nmec)
  const courseIds = exchanges.flatMap((move) => (move.course ? [move.course.course] : []))
  const courseInfo = exchanges.flatMap((move) =>
    move.course ? [{ id: move.course.course, acronym: move.course.acronym }] : [],
  )
  const classesToAdd = exchanges.flatMap((move): Array<ClassDescriptor> =>
    move.course && move.toClass ? [{ classInfo: move.toClass, courseInfo: move.course, slotInfo: undefined }] : [],
  )

  return (
    <div className="flex justify-between items-center gap-6 py-2">
      <Person name={participant_name} nmec={participant_nmec} />

      <div className="flex-1 max-w-md">
        <div className="flex flex-col gap-y-2 border-gray-200 border-2 rounded-md p-2 px-4">
          {exchanges.map((exchange, index) => (
            <div
              key={`${exchange.occurrenceId}-${exchange.fromClass?.id ?? 'from'}-${exchange.toClass?.id ?? 'to'}-${index}`}
              className="flex justify-between items-center gap-3"
            >
              <span className="font-bold">{exchange.course?.acronym ?? `#${exchange.occurrenceId}`}</span>
              <div className="flex gap-2 items-center text-muted-foreground">
                <span>{exchange.fromClass?.name ?? 'N/A'}</span>
                <ArrowRightIcon size={14} />
                <span className="text-foreground font-medium">{exchange.toClass?.name ?? 'N/A'}</span>
              </div>
              <span className="text-xs italic">
                ({exchange.fromClass?.vacancies ?? 'N/A'}
                <ArrowRightIcon className="inline mx-0.5" size={10} />
                {exchange.toClass?.vacancies ?? 'N/A'} {'vagas'})
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex gap-2">
        <AdminPreviewSchedule originalSchedule={schedule} classesToAdd={classesToAdd} />
        {showTreatButton && (
          <TreatExchangeButton
            nmec={participant_nmec}
            variant="secondary"
            courseId={courseIds}
            courseInfo={courseInfo}
          />
        )}
        {canEmail ? (
          <AdminSendEmail
            nmec={participant_nmec}
            subject="Pedido de troca de turmas"
            message={listEmailExchanges(
              exchanges.map((option) => ({
                participant_nmec: option.userId,
                participant_name: option.userName,
                goes_from: option.fromClass?.name ?? 'N/A',
                goes_to: option.toClass?.name ?? 'N/A',
                course_acronym: option.course?.acronym ?? `#${option.occurrenceId}`,
              })),
            )}
            onClick={async () => {}} //no action needed here
          />
        ) : (
          <Button variant="primary" size="md" disabled title="Disponível quando os detalhes da troca carregarem.">
            Email
          </Button>
        )}
      </div>
    </div>
  )
}
