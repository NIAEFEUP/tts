import { useEffect, useState } from 'react'
import type { ClassDescriptor } from '../../../../@types'
import type { AdminExchangeView } from '../../../../api/services/adminExchangeView'
import { Card, CardContent, CardHeader, CardTitle } from '../../../ui/card'
import { Button } from '../../../ui/new/button'
import { ArrowRightIcon, ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { Person } from './Person'
import { ExchangeStatus } from './ExchangeStatus'
import { AdminPreviewSchedule } from '../AdminPreviewSchedule'
import { AdminRequestCardFooter } from './AdminRequestCardFooter'
import useStudentsSchedule from '../../../../hooks/admin/useStudentsSchedule'
import { RequestDate } from './RequestDate'
import { listEmailExchanges } from '../../../../utils/mail'
import { AdminRequestType } from '../../../../utils/exchange'
import { hasDecidableAdminCycle } from '../../../../utils/admin/exchanges'

type Props = {
  exchange: AdminExchangeView
}

export const SingleStudentExchangeCard = ({ exchange }: Props) => {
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
  const canDecide = hasDecidableAdminCycle(exchangeState)

  return (
    <>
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
                    {[...exchangeState.moves]
                      .sort((a, b) => (a.course?.acronym ?? '').localeCompare(b.course?.acronym ?? ''))
                      .map((move, index) => (
                        <div
                          key={`${move.occurrenceId}-${move.fromClass?.id ?? 'from'}-${move.toClass?.id ?? 'to'}-${index}`}
                          className="flex justify-between items-center gap-3 text-left"
                        >
                          <span className="font-bold">{move.course?.acronym || 'N/A'}</span>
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
                        </div>
                      ))}
                  </div>
                </div>
                <div>
                  <AdminPreviewSchedule originalSchedule={schedule} classesToAdd={classesToAdd} />
                </div>
              </div>
              <div className="bg-slate-50 dark:bg-slate-900 p-3 rounded-md text-left">
                <h2 className="font-bold text-base  ">Motivo</h2>
                <p className="text-sm leading-relaxed">{exchangeState.message}</p>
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
                goes_from: move.fromClass?.name ?? 'N/A',
                goes_to: move.toClass?.name ?? 'N/A',
                course_acronym: move.course?.acronym ?? `#${move.occurrenceId}`,
              })),
            )}
            requestType={AdminRequestType.URGENT_EXCHANGE}
            requestId={exchangeState.id}
            cycleId={exchangeState.cycleId}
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
    </>
  )
}
