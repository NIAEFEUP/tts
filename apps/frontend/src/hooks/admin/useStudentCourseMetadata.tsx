import useSWR from 'swr'
import studentService from '../../api/services/studentService'

export default (nmec: string, courseIds: Array<number>) => {
  // The ids stay in the key so two cards for the same student with different courses don't share a map.
  const key = courseIds.length > 0 ? ['v1/students', nmec, 'courses-metadata', ...courseIds] : null

  const { data, error, mutate } = useSWR(key, () => studentService.getCoursesMetadata(nmec, courseIds))

  return {
    studentCourseMetadata: data ?? null,
    error,
    loading: !data,
    mutate,
  }
}
