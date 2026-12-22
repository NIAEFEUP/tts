import { useEffect, useState } from 'react'
import type { ClassDescriptor } from '../../@types'
import type { AdminExchangeView } from '../../api/services/adminExchangeView'
import { Button } from '../ui/new/button'
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card'
import { ExchangeStatus } from './requests/cards/ExchangeStatus'
import { Person } from './requests/cards/Person'
import { RequestDate } from './requests/cards/RequestDate'
import { ArrowRightIcon, ChevronDownIcon, ChevronUpIcon, BadgeCheck, BadgeX, BadgeInfo } from 'lucide-react'
import { AdminPreviewSchedule } from './requests/AdminPreviewSchedule'
import useStudentsSchedule from '../../hooks/admin/useStudentsSchedule'
import { AdminRequestCardFooter } from './requests/cards/AdminRequestCardFooter'
import { listEmailExchanges } from '../../utils/mail'
import { AdminRequestType } from '../../utils/exchange'

type Props = {
  exchange: AdminExchangeView
}

export const AdminMarketplaceExchangesCard = ({ exchange }: Props) => {
  const diffvacancies = (from: number | null | undefined, to: number | null | undefined) => {
    const diff = (to ?? 0) - (from ?? 0)
    if (diff <= 0) {
      return <BadgeX className="w-5 h-5 stroke-red-400" />
    }
    if (diff === 1) {
      return <BadgeInfo className="w-5 h-5 stroke-yellow-300 " />
    }
    if (diff >= 2) {
      return <BadgeCheck className="w-5 h-5 stroke-green-500" />
    }
  }
  const [open, setOpen] = useState<boolean>(false)
  const [exchangeState, setExchangeState] = useState(exchange)

  useEffect(() => {
    setExchangeState(exchange)
  }, [exchange])

  const { schedule } = useStudentsSchedule(exchangeState.creatorId)
  const courseIds = exchangeState.moves.flatMap((move) => (move.course ? [move.course.course] : []))
  const courseInfo = exchangeState.moves.flatMap((move) =>
    move.course ? [{ id: move.course.course, acronym: move.course.acronym }] : [],
  )
  const classesToAdd = exchangeState.moves.flatMap((move): Array<ClassDescriptor> =>
    move.course && move.toClass ? [{ classInfo: move.toClass, courseInfo: move.course, slotInfo: undefined }] : [],
  )
  const canDecide =
    exchangeState.cycleStatus === 'PENDING' &&
    (exchangeState.adminState === 'UNTREATED' || exchangeState.adminState === 'AWAITING_INFORMATION')

  return (
    <Card>
      <CardHeader className="flex flex-row justify-between items-center py-4 px-9">
        <div className="flex gap-4 items-center">
          <div className="flex flex-col gap-1 ">
            <div className="flex gap-2 items-center text-left">
              <CardTitle>
                <span className="font-bold">{`#${exchangeState.id}`}</span>
              </CardTitle>
              <ExchangeStatus exchange={exchangeState} />
            </div>
            {!open && <RequestDate date={exchangeState.createdAt} />}
          </div>
          {!open && (
            <>
              <Person name={exchangeState.creatorName} nmec={exchangeState.creatorId} />
            </>
          )}
        </div>
        <div>
          <Button onClick={() => setOpen((prev) => !prev)} variant="outline">
            {open ? <ChevronUpIcon size={18} strokeWidth={2.5} /> : <ChevronDownIcon size={18} strokeWidth={2.5} />}
          </Button>
        </div>
      </CardHeader>

      <CardContent className={`w-full ${open ? 'pt-0 pb-4 px-9' : 'p-0'}`}>
        {open && (
          <div className="flex flex-col gap-y-6">
            <div className="flex justify-between items-center gap-6 py-2">
              <Person name={exchangeState.creatorName} nmec={exchangeState.creatorId} />
              <div className="flex-1 max-w-md">
                <div className="flex flex-col gap-y-2 border-gray-200 border-2 rounded-md p-2 px-4">
                  {exchangeState.moves.map((move, index) => (
                    <div
                      key={`${move.occurrenceId}-${move.fromClass?.id ?? 'from'}-${move.toClass?.id ?? 'to'}-${index}`}
                      className="flex justify-between items-center gap-3 text-left"
                    >
                      <span className="font-bold">{move.course?.acronym ?? `#${move.occurrenceId}`}</span>
                      <div className="flex gap-2 items-center text-muted-foreground">
                        <span>{move.fromClass?.name || 'N/A'}</span>
                        <ArrowRightIcon size={14} />
                        <span className="text-foreground font-medium">{move.toClass?.name || 'N/A'}</span>
                      </div>
                      <span className="text-xs italic">
                        ({move.fromClass?.vacancies ?? 'N/A'}
                        <ArrowRightIcon className="inline mx-0.5" size={10} />
                        {move.toClass?.vacancies ?? 'N/A'} {'vagas'})
                      </span>
                      {diffvacancies(move.fromClass?.vacancies, move.toClass?.vacancies)}
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <AdminPreviewSchedule originalSchedule={schedule} classesToAdd={classesToAdd} />
              </div>
            </div>
          </div>
        )}
      </CardContent>

      {open && (
        <AdminRequestCardFooter
          nmecs={[exchangeState.creatorId]}
          exchangeMessage={listEmailExchanges(
            exchangeState.moves.map((move) => ({
              participant_name: move.userName,
              participant_nmec: move.userId,
              goes_from: move.fromClass?.name,
              goes_to: move.toClass?.name,
              course_acronym: move.course?.acronym ?? `#${move.occurrenceId}`,
            })),
          )}
          requestType={AdminRequestType.URGENT_EXCHANGE}
          requestId={exchangeState.id}
          canDecide={canDecide}
          onStateChange={(update) =>
            setExchangeState((prev) => ({
              ...prev,
              adminState: update.adminState,
              cycleStatus: update.cycleStatus ?? prev.cycleStatus,
              lastValidatedAt: update.lastValidatedAt ?? prev.lastValidatedAt,
            }))
          }
          courseId={courseIds}
          courseInfo={courseInfo}
        />
      )}
    </Card>
  )
}
