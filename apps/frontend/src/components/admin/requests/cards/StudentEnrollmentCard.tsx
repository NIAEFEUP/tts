import { Check, ChevronDownIcon, ChevronUpIcon, X } from 'lucide-react'
import type { AdminEnrollmentView } from '../../../../api/services/adminEnrollmentView'
import { Button } from '../../../ui/new/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../../ui/card'
import { Person } from './Person'
import { useEffect, useState } from 'react'
import { AdminPreviewSchedule } from '../AdminPreviewSchedule'
import { AdminRequestCardFooter } from './AdminRequestCardFooter'
import useStudentsSchedule from '../../../../hooks/admin/useStudentsSchedule'
import { RequestDate } from './RequestDate'
import { AdminRequestType } from '../../../../utils/exchange'
import { ExchangeStatus } from './ExchangeStatus'
import { listEmailEnrollments } from '../../../../utils/mail'
import { enrollmentPreviewClasses, isDecidableEnrollment } from '../../../../utils/admin/enrollments'

type Props = {
  enrollment: AdminEnrollmentView
}

/**
 * Card to show enrollments in the admin page
 */
export const StudentEnrollmentCard = ({ enrollment }: Props) => {
  const [open, setOpen] = useState<boolean>(false)
  const [enrollmentState, setEnrollmentState] = useState(enrollment)

  useEffect(() => {
    setEnrollmentState(enrollment)
  }, [enrollment])

  const { schedule } = useStudentsSchedule(enrollment.userId)
  const courses = enrollment.options.flatMap(({ course }) => (course ? [course] : []))

  return (
    <Card>
      <CardHeader className="flex flex-row justify-between items-center py-4 px-9">
        <div className="flex gap-4 items-center">
          <div className="flex flex-col gap-1 ">
            <div className="flex gap-2 items-center text-left">
              <CardTitle>
                <span className="font-bold">{`#${enrollment.id}`}</span>
              </CardTitle>
              <ExchangeStatus exchange={{ admin_state: enrollmentState.adminState }} />
            </div>

            {!open && <RequestDate date={enrollment.createdAt} />}
          </div>
          {!open && (
            <>
              <Person
                key={'enrollment-person-' + enrollment.userName}
                name={enrollment.userName}
                nmec={enrollment.userId}
              />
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
          <div className="flex flex-col gap-y-8">
            <div className="flex flex-row justify-between">
              <Person name={enrollment.userName} nmec={enrollment.userId} />
              <div className="flex flex-row gap-x-2">
                {[...enrollment.options]
                  .sort((a, b) => a.occurrence.courseUnit.acronym.localeCompare(b.occurrence.courseUnit.acronym))
                  .map(({ occurrence, enrolling }) => (
                    <div key={`${occurrence.id}-${occurrence.year}`}>
                      <div className="flex flex-row gap-x-2 items-center border-gray-200 border-2 rounded-md p-2 px-4">
                        <span className="font-bold text-lg">{occurrence.courseUnit.acronym}</span>
                        {enrolling ? <Check className="text-green-400" /> : <X className="text-red-400" />}
                      </div>
                    </div>
                  ))}{' '}
              </div>
              <div>
                <AdminPreviewSchedule
                  originalSchedule={schedule}
                  classesToAdd={enrollmentPreviewClasses(enrollment.options, schedule)}
                />
              </div>
            </div>
          </div>
        )}
      </CardContent>

      {open && (
        <AdminRequestCardFooter
          nmecs={[enrollment.userId]}
          exchangeMessage={listEmailEnrollments(
            enrollment.options.map(({ occurrence }) => ({
              participant_name: enrollment.userName,
              participant_nmec: enrollment.userId,
              course_unit: occurrence.courseUnit,
            })),
          )}
          requestType={AdminRequestType.ENROLLMENT}
          requestId={enrollment.id}
          canDecide={isDecidableEnrollment(enrollmentState)}
          onStateChange={({ adminState }) => setEnrollmentState((prev) => ({ ...prev, adminState }))}
          courseId={courses.map(({ course }) => course)}
          courseInfo={courses.map(({ course, acronym }) => ({ id: course, acronym }))}
        />
      )}
    </Card>
  )
}
