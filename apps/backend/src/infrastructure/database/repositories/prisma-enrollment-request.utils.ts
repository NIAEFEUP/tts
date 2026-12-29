import type {
  EnrollmentRequest,
  EnrollmentRequestAdminState,
  EnrollmentRequestOption,
  EnrollmentRequestStatus,
} from '@/domain/ports/enrollment-request.repository'
import type { Db } from '@/infrastructure/database/prisma'

import { toCourseUnitSemester } from './course-unit-mapper'

export type RequestRow = {
  id: string
  userId: string
  status: EnrollmentRequestStatus
  adminState: EnrollmentRequestAdminState
  createdAt: { epochMilliseconds: number }
  updatedAt: { epochMilliseconds: number }
}

/** An option row embedded by including `options` on the parent query. */
export type RequestOptionRow = {
  occurrenceId: number
  occurrenceYear: number
  enrolling: boolean
  adminState: EnrollmentRequestOption['adminState']
}

export type RequestRowWithOptions = RequestRow & { options: RequestOptionRow[] }

export const REQUEST_COLUMNS = ['id', 'userId', 'status', 'adminState', 'createdAt', 'updatedAt'] as const
export const REQUEST_OPTION_COLUMNS = ['occurrenceId', 'occurrenceYear', 'enrolling', 'adminState'] as const

type OrmClient = { orm: Db['orm'] }

/**
 * Hydrates requests whose options were included in the parent query. The
 * parent row and its options therefore come from one statement and one
 * snapshot, so a concurrent cancel or decision cannot return a `PENDING`
 * request with options from a newer state.
 */
export async function loadEnrollmentRequests(
  client: OrmClient,
  rows: RequestRowWithOptions[],
): Promise<EnrollmentRequest[]> {
  if (rows.length === 0) return []

  const options = rows
    .flatMap((row) =>
      row.options.map((option) => ({
        requestId: row.id,
        ...option,
      })),
    )
    .sort((a, b) => a.occurrenceId - b.occurrenceId)

  const optionsByRequestId = new Map<string, EnrollmentRequestOption[]>()
  if (options.length > 0) {
    const occurrenceIds = [...new Set(options.map((option) => option.occurrenceId))]
    const occurrences = await client.orm.public.Occurrence.where((occurrence) => occurrence.id.in(occurrenceIds))
      .include('courseUnit', (courseUnit) => courseUnit.select('id', 'acronym', 'name'))
      .all()
    const occurrencesByKey = new Map(
      occurrences.map((occurrence) => [`${occurrence.id}:${occurrence.year}`, occurrence] as const),
    )

    for (const option of options) {
      const occurrence = occurrencesByKey.get(`${option.occurrenceId}:${option.occurrenceYear}`)
      if (!occurrence?.courseUnit)
        throw new Error(`Occurrence ${option.occurrenceId}:${option.occurrenceYear} not found`)

      const view: EnrollmentRequestOption = {
        occurrence: {
          id: occurrence.id,
          year: occurrence.year,
          semester: toCourseUnitSemester(occurrence.semester),
          courseUnit: {
            id: occurrence.courseUnit.id,
            acronym: occurrence.courseUnit.acronym,
            name: occurrence.courseUnit.name,
          },
        },
        enrolling: option.enrolling,
        adminState: option.adminState,
      }
      const assigned = optionsByRequestId.get(option.requestId)
      if (assigned) assigned.push(view)
      else optionsByRequestId.set(option.requestId, [view])
    }
  }

  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    status: row.status,
    adminState: row.adminState,
    createdAt: new Date(row.createdAt.epochMilliseconds),
    updatedAt: new Date(row.updatedAt.epochMilliseconds),
    options: optionsByRequestId.get(row.id) ?? [],
  }))
}
