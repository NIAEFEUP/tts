import { client } from '@/api/client'
import { edenErrorMessage } from '@/api/errors'
import type { ClassInfo, CourseInfo, SlotInfo } from '@/@types'
import { getAcademicYear } from '@/utils'

type Occurrence = NonNullable<
  Awaited<ReturnType<ReturnType<typeof client.v1.courses>['occurrences']['get']>>['data']
>[number]
type OccurrenceWithClasses = NonNullable<
  Awaited<ReturnType<ReturnType<typeof client.v1.occurrences>['classes']['get']>>['data']
>

// Keep the encoded query under 700 characters per batch, even for 10-digit IDs.
const HASH_BATCH_SIZE = 50

/** Maps an occurrence row (course unit fields joined in) to the planner's `CourseInfo`. */
export const toCourseInfo = (occurrence: Occurrence): CourseInfo => ({
  id: occurrence.id,
  course: occurrence.courseId,
  occurrenceYear: occurrence.year,
  course_unit_year: occurrence.courseUnitYear,
  course_unit_id: occurrence.courseUnitId,
  ects: occurrence.ects,
  acronym: occurrence.acronym,
  name: occurrence.name,
  url: occurrence.url,
  hash: occurrence.hash,
})

export const toCourseInfoWithClasses = (occurrence: OccurrenceWithClasses): CourseInfo & { classes: ClassInfo[] } => ({
  ...toCourseInfo(occurrence),
  classes: occurrence.classes.map((classInfo): ClassInfo => ({
    id: classInfo.id,
    name: classInfo.name,
    vacancies: classInfo.vacancies ?? undefined,
    filteredTeachers:
      classInfo.filteredTeachers ?? classInfo.slots.flatMap((slot) => slot.professors.map((professor) => professor.id)),
    slots: classInfo.slots.map((slot): SlotInfo => ({
      id: slot.id,
      lesson_type: slot.lessonType,
      day: slot.dayOfWeek - 1,
      start_time: slot.startMinute / 60,
      duration: slot.durationMin / 60,
      location: slot.location ?? '',
      professors: slot.professors.map((professor) => ({
        id: professor.id,
        acronym: professor.acronym ?? '',
        name: professor.name ?? '',
      })),
    })),
  })),
})

const getClasses = async (occurrenceId: number, year = getAcademicYear()): Promise<CourseInfo> => {
  const { data, error } = await client.v1.occurrences({ id: occurrenceId }).classes.get({
    query: { year },
  })

  if (error) throw error
  return toCourseInfoWithClasses(data)
}

const getHashes = async (occurrences: Pick<CourseInfo, 'id' | 'occurrenceYear'>[]): Promise<Record<number, string>> => {
  const hashes: Record<number, string> = {}
  const yearsById = new Map(occurrences.map(({ id, occurrenceYear }) => [id, occurrenceYear]))
  const ids = [...yearsById.keys()]

  for (let offset = 0; offset < ids.length; offset += HASH_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + HASH_BATCH_SIZE)
    const { data, error } = await client.v1.occurrences.hashes.get({ query: { ids: batch.join(',') } })
    if (error) throw error

    for (const { occurrenceId, year, hash } of data) {
      if (year === yearsById.get(occurrenceId)) {
        hashes[occurrenceId] = hash
      }
    }
  }

  return hashes
}

const getStudents = async (occurrenceId: number, year = getAcademicYear()) => {
  const { data, error } = await client.v1.occurrences({ id: occurrenceId }).students.get({
    query: { year },
  })

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar os estudantes da unidade curricular.'))
  return data
}

const occurrenceService = { getClasses, getHashes, getStudents }

export default occurrenceService
