import type { ClassDescriptor, CourseInfo } from '../../@types'
import { client } from '../client'
import { edenErrorMessage, readEdenError } from '../errors'
import { toClassDescriptor } from './scheduleService'

type EligibleOccurrence = NonNullable<
  Awaited<ReturnType<(typeof client.v1.users.me)['eligible-occurrences']['get']>>['data']
>[number]

/**
 * Maps an occurrence-oriented eligible unit onto the `CourseInfo` shape the
 * exchange components already consume.
 *
 * `id` stays the Sigarra occurrence id, matching what the legacy exchange
 * endpoints already received. `course_unit_id` is the catalog's internal course
 * unit id; no exchange component reads it today.
 */
const toCourseInfo = (occurrence: EligibleOccurrence): CourseInfo => ({
  id: occurrence.id,
  occurrenceYear: occurrence.year,
  course: occurrence.courseId,
  course_unit_id: occurrence.courseUnitId,
  course_unit_year: occurrence.courseUnitYear,
  ects: occurrence.ects,
  acronym: occurrence.acronym,
  name: occurrence.name,
  url: occurrence.url,
  hash: occurrence.hash,
})

const getEligibleOccurrences = async (): Promise<CourseInfo[]> => {
  const { data, error } = await client.v1.users.me['eligible-occurrences'].get()
  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar as unidades curriculares'))
  return data.map(toCourseInfo)
}

/**
 * Public student profile (name only) — `GET /v1/students/:nmec`, any signed-in user.
 * TODO(#945): the admin cards still read the name off the exchange payload; wire them up once the listings migrate.
 */
const getProfile = async (nmec: string) => {
  const { data, error } = await client.v1.students({ nmec }).get()
  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar o perfil do estudante'))
  return data
}

/** Another student's schedule — `GET /v1/students/:nmec/schedule` (admin, the student, or a classmate). */
const getSchedule = async (nmec: string): Promise<ClassDescriptor[]> => {
  const { data, error } = await client.v1.students({ nmec }).schedule.get()
  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar o horário do estudante'))
  return data.map(toClassDescriptor)
}

/**
 * `fest_id` metadata for one course — `GET /v1/students/:nmec/courses/:courseId/metadata`, admin only.
 * Returns `null` when no row was scraped for that course (404) — an expected state, not a failure.
 */
const getCourseMetadata = async (nmec: string, courseId: number) => {
  const { data, error } = await client.v1.students({ nmec }).courses({ courseId }).metadata.get()
  if (error) {
    if (readEdenError(error)?.code === 'student-course-metadata-not-found') return null
    throw new Error(edenErrorMessage(error, 'Erro ao carregar os dados da unidade curricular'))
  }
  return data
}

/**
 * One request per course id — there is no batch endpoint. Courses without a
 * scraped row are skipped quietly; any other failure is logged and skipped too,
 * so one bad course does not discard the rest of the map.
 */
const getCoursesMetadata = async (nmec: string, courseIds: Array<number>) => {
  const map = new Map<number, NonNullable<Awaited<ReturnType<typeof getCourseMetadata>>>>()
  for (const courseId of courseIds) {
    try {
      const metadata = await getCourseMetadata(nmec, courseId)
      if (metadata) map.set(courseId, metadata)
    } catch (error) {
      console.error(`Metadata for student ${nmec}, course ${courseId}:`, error)
    }
  }
  return map
}

const studentService = {
  getEligibleOccurrences,
  getProfile,
  getSchedule,
  getCourseMetadata,
  getCoursesMetadata,
}

export default studentService
