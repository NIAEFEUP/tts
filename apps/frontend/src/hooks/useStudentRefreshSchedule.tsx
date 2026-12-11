import { useContext } from 'react'
import { useSWRConfig } from 'swr'
import useSWRMutation from 'swr/mutation'

import { edenErrorMessage } from '../api/errors'
import scheduleService from '../api/services/scheduleService'
import { toast } from '../components/ui/new/toaster'
import SessionContext from '../contexts/SessionContext'
import { ELIGIBLE_OCCURRENCES_KEY } from './useStudentCourseUnits'
import { scheduleKey } from './useSchedule'

/**
 * Resyncs the student's schedule from Sigarra. Kept as a mutation instead of a
 * SWR fetch because it is expensive and side-effecting: it must only run when
 * the user clicks Refresh, never on mount.
 */
export default () => {
  const { user } = useContext(SessionContext)
  const { mutate } = useSWRConfig()

  const submit = async () => {
    let refreshed
    try {
      refreshed = await scheduleService.refreshMySchedule()
    } catch (error) {
      toast({
        variant: 'negative',
        title: 'Não foi possível atualizar o horário',
        description: edenErrorMessage(error, 'Tenta novamente daqui a pouco.'),
      })
      return null
    }

    // The refresh replaces the enrollments, so both the schedule and the
    // eligible occurrences can have changed. SWR surfaces any revalidation
    // error on its own; only the refresh itself gets a toast.
    await Promise.allSettled([mutate(scheduleKey(user?.username)), mutate(ELIGIBLE_OCCURRENCES_KEY)])

    return refreshed
  }

  const { trigger, isMutating } = useSWRMutation('refresh-student-schedule', submit)

  return {
    forceRefreshStudentSchedule: trigger,
    isRefreshingStudentSchedule: isMutating,
  }
}
