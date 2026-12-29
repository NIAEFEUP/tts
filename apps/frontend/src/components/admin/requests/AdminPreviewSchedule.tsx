import { ClassDescriptor } from '../../../@types'
import ScheduleContext from '../../../contexts/ScheduleContext'
import { isSameOccurrence } from '../../../utils/admin/enrollments'
import ExchangeSchedule from '../../exchange/schedule/ExchangeSchedule'
import { Button } from '../../ui/new/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '../../ui/dialog'

type Props = {
  originalSchedule: Array<ClassDescriptor>
  classesToAdd: Array<ClassDescriptor>
}

/**
 * This is the component that will show the schedule of a student if request is accepted.
 */
export const AdminPreviewSchedule = ({ originalSchedule, classesToAdd }: Props) => {
  const currentSchedule = originalSchedule?.filter(({ classInfo, courseInfo }) => classInfo && courseInfo)
  const schedule = currentSchedule && [
    ...currentSchedule.filter(
      ({ courseInfo }) => !classesToAdd.some((newClass) => isSameOccurrence(newClass.courseInfo, courseInfo)),
    ),
    ...classesToAdd.filter(({ classInfo, courseInfo }) => classInfo && courseInfo),
  ]

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Visualizar</Button>
      </DialogTrigger>
      <DialogContent className="max-w-fit max-h-fit p-4">
        <DialogHeader className="w-[50em]">
          <DialogTitle>Prever horário</DialogTitle>
        </DialogHeader>
        <ScheduleContext.Provider
          value={{
            originalExchangeSchedule: currentSchedule,
            exchangeSchedule: schedule,
            setExchangeSchedule: () => {},
            enrolledCourseUnits: [],
            loadingSchedule: false,
          }}
        >
          <div className="lg:min-h-adjusted order-1 col-span-12 min-h-min rounded-sm bg-lightest px-3 py-3 dark:bg-dark lg:col-span-9 2xl:px-5 2xl:py-5">
            <ExchangeSchedule />
          </div>
        </ScheduleContext.Provider>
      </DialogContent>
    </Dialog>
  )
}
