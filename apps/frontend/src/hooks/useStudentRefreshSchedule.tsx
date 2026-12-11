import { useContext } from 'react'
import { useSWRConfig } from 'swr'
import useSWRMutation from 'swr/mutation'

import { readEdenError } from '../api/errors'
import scheduleService from '../api/services/scheduleService'
import studentService from '../api/services/studentService'
import { toast } from '../components/ui/new/toaster'
import SessionContext from '../contexts/SessionContext'
import { scheduleRefreshErrorToText } from '../utils/error'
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

  /** Backend codes mapped to Portuguese copy; unknown codes use the fallback. */
  const errorMessage = (error: unknown, fallback: string) => {
    const body = readEdenError(error)
    if (!body) return fallback

    console.error('Schedule refresh failed:', body.error)
    return scheduleRefreshErrorToText[body.code] ?? fallback
  }

  const submit = async () => {
    try {
      await scheduleService.refreshMySchedule()
    } catch (error) {
      toast({
        variant: 'negative',
        title: 'Não foi possível atualizar o horário',
        description: errorMessage(error, 'Tenta novamente daqui a pouco.'),
      })
      return null
    }

    // Fetch the two views explicitly instead of firing SWR revalidations: SWR
    // resolves a revalidation even when its request failed, so the refresh
    // action could not tell that the preview is stale. Only write the cache
    // when both loads succeed, otherwise the preview and the sidebar would
    // disagree about the student's enrollments.
    const [scheduleResult, eligibleResult] = await Promise.allSettled([
      scheduleService.getMySchedule(),
      studentService.getEligibleOccurrences(),
    ])

    if (scheduleResult.status === 'rejected' || eligibleResult.status === 'rejected') {
      toast({
        variant: 'negative',
        title: 'Horário atualizado, mas não foi possível recarregá-lo',
        description: 'Atualiza a página para veres o horário mais recente.',
      })
      return null
    }

    await Promise.all([
      mutate(scheduleKey(user?.username), scheduleResult.value, { revalidate: false }),
      mutate(ELIGIBLE_OCCURRENCES_KEY, eligibleResult.value, { revalidate: false }),
    ])

    return scheduleResult.value
  }

  const { trigger, isMutating } = useSWRMutation('refresh-student-schedule', submit)

  return {
    forceRefreshStudentSchedule: trigger,
    isRefreshingStudentSchedule: isMutating,
  }
}
