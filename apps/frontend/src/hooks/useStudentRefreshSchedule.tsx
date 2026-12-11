import { useContext } from 'react'
import { useSWRConfig } from 'swr'
import useSWRMutation from 'swr/mutation'

import { edenErrorMessage } from '../api/errors'
import scheduleService from '../api/services/scheduleService'
import studentService from '../api/services/studentService'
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

    // Fetch the two views explicitly instead of firing SWR revalidations: SWR
    // resolves a revalidation even when its request failed, so the refresh
    // action could not tell that the preview is stale. Write the results back
    // with `revalidate: false` so every mounted consumer still updates.
    const [scheduleResult, eligibleResult] = await Promise.allSettled([
      scheduleService.getMySchedule(),
      studentService.getEligibleOccurrences(),
    ])

    const writes: Array<Promise<unknown>> = []
    if (scheduleResult.status === 'fulfilled') {
      writes.push(mutate(scheduleKey(user?.username), scheduleResult.value, { revalidate: false }))
    }
    if (eligibleResult.status === 'fulfilled') {
      writes.push(mutate(ELIGIBLE_OCCURRENCES_KEY, eligibleResult.value, { revalidate: false }))
    }
    await Promise.all(writes)

    if (scheduleResult.status === 'rejected' || eligibleResult.status === 'rejected') {
      toast({
        variant: 'negative',
        title: 'Horário atualizado, mas não foi possível recarregá-lo',
        description: 'Atualiza a página para veres o horário mais recente.',
      })
    }

    // SWR keeps the same cached reference when a revalidation returns deeply
    // equal data, so the caller applies this array to the preview explicitly.
    return {
      refreshed,
      schedule: scheduleResult.status === 'fulfilled' ? scheduleResult.value : null,
    }
  }

  const { trigger, isMutating } = useSWRMutation('refresh-student-schedule', submit)

  return {
    forceRefreshStudentSchedule: trigger,
    isRefreshingStudentSchedule: isMutating,
  }
}
