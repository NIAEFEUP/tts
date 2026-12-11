import useSWR from 'swr'
import studentService from '../../api/services/studentService'

export default (nmec: string) => {
  const { data, error, mutate, isValidating } = useSWR(
    nmec ? ['v1/students', nmec, 'schedule'] : null,
    () => studentService.getSchedule(nmec),
    // Every card on the requests page calls this; a 403/404 must not become a retry storm.
    { shouldRetryOnError: false },
  )

  return {
    schedule: data ?? null,
    // The v1 endpoint dropped legacy `noChanges`; kept for the old return shape, nothing reads it.
    sigarraSynced: null,
    error,
    loading: !data,
    isValidating,
    mutate,
  }
}
