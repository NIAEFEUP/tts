import { client } from '@/api/client'
import { edenErrorMessage } from '../errors'

type AdminCourse = NonNullable<Awaited<ReturnType<typeof client.v1.admin.courses.get>>['data']>[number]
type AdminOccurrence = NonNullable<Awaited<ReturnType<typeof client.v1.admin.occurrences.get>>['data']>[number]

/** The wire payload every exchange-period write sends. */
type PeriodRange = {
  startsAt: Date
  endsAt: Date
}

/**
 * Courses the signed-in admin manages — `GET /v1/admin/courses`.
 * Ordered by acronym; an admin with no scope gets an empty list.
 */
const getCourses = async (): Promise<AdminCourse[]> => {
  const { data, error } = await client.v1.admin.courses.get()
  if (error) throw error
  return data
}

/**
 * Occurrences the signed-in admin manages — `GET /v1/admin/occurrences`.
 * Ordered by year (newest first) then id; an admin with no scope gets an empty list.
 */
const getOccurrences = async (): Promise<AdminOccurrence[]> => {
  const { data, error } = await client.v1.admin.occurrences.get()
  if (error) throw error
  return data
}

/**
 * Opens one period for a single occurrence — `POST /v1/occurrences/:id/periods`.
 * Occurrences are keyed by `(id, year)`, so the year travels as a query param.
 */
const createPeriod = async (occurrence: { id: number; year: number }, { startsAt, endsAt }: PeriodRange) => {
  const { data, error } = await client.v1
    .occurrences({ id: occurrence.id })
    .periods.post(
      { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
      { query: { year: occurrence.year } },
    )

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao adicionar período.'))
  return data
}

/**
 * Updates a single period — `PUT /v1/occurrences/:id/periods/:periodId`.
 * `occurrenceId` is the occurrence the period belongs to, not a shared window id.
 */
const updatePeriod = async (occurrenceId: number, periodId: string, { startsAt, endsAt }: PeriodRange) => {
  const { data, error } = await client.v1
    .occurrences({ id: occurrenceId })
    .periods({ periodId })
    .put({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })

  if (error)
    throw new Error(
      edenErrorMessage(error, 'Erro ao atualizar período.', {
        'exchange-period-has-pending-requests':
          'Não é possível alterar este período porque existem pedidos de troca pendentes. O novo intervalo tem de incluir esses pedidos.',
      }),
    )
  return data
}

/**
 * Removes a single period — `DELETE /v1/occurrences/:id/periods/:periodId`.
 * `occurrenceId` is the occurrence the period belongs to, not a shared window id.
 */
const deletePeriod = async (occurrenceId: number, periodId: string) => {
  const { error } = await client.v1.occurrences({ id: occurrenceId }).periods({ periodId }).delete()

  if (error)
    throw new Error(
      edenErrorMessage(error, 'Erro ao remover período.', {
        'exchange-period-has-pending-requests':
          'Não é possível remover este período porque existem pedidos de troca pendentes.',
      }),
    )
}

/**
 * Opens a window for every occurrence of a course — `POST /v1/courses/:id/periods`.
 * The backend fans the window out into one period row per occurrence.
 */
const createCoursePeriod = async (courseId: number, { startsAt, endsAt }: PeriodRange) => {
  const { data, error } = await client.v1
    .courses({ id: courseId })
    .periods.post({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao adicionar período.'))
  return data
}

const adminService = {
  getCourses,
  getOccurrences,
  createPeriod,
  updatePeriod,
  deletePeriod,
  createCoursePeriod,
}

export type { AdminCourse, AdminOccurrence }
export default adminService
