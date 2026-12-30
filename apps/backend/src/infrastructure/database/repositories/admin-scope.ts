import { and, or } from '@prisma/orm-postgres/orm-client'

import type { CourseUnitSemester, CourseUnitYear } from '@/domain/ports/course-unit.repository'
import type { Db } from '@/infrastructure/database/prisma'

import { toCourseUnitSemester, toCourseUnitYear } from './course-unit-mapper'

type DbClient = Pick<Db, 'orm'>

const OCCURRENCE_COLUMNS = ['id', 'year', 'courseId', 'courseUnitId', 'semester', 'ects', 'url', 'hash'] as const

type OccurrenceRow = {
  id: number
  year: number
  courseId: number
  courseUnitId: number
  semester: number
  ects: number
  url: string
  hash: string
}

/** An occurrence in the effective admin scope, with its course unit's curricular year. */
export type AdminScopedOccurrence = {
  id: number
  year: number
  courseId: number
  courseUnitId: number
  semester: CourseUnitSemester
  ects: number
  url: string
  hash: string
  courseUnitYear: CourseUnitYear
}

export type AdminOccurrenceScope = {
  /** A SUPERUSER sees and manages every occurrence, with or without scope rows. */
  unrestricted: boolean
  occurrences: AdminScopedOccurrence[]
}

async function withCourseUnitYear(client: DbClient, rows: OccurrenceRow[]): Promise<AdminScopedOccurrence[]> {
  if (rows.length === 0) return []

  const unitIds = [...new Set(rows.map((row) => row.courseUnitId))]
  const units = await client.orm.public.CourseUnit.where((unit) => unit.id.in(unitIds))
    .select('id', 'courseUnitYear')
    .all()
  const yearsById = new Map(units.map((unit) => [unit.id, unit.courseUnitYear] as const))

  return rows.map((row) => {
    const courseUnitYear = yearsById.get(row.courseUnitId)
    if (courseUnitYear === undefined) throw new Error(`Course unit ${row.courseUnitId} not found`)

    return {
      ...row,
      semester: toCourseUnitSemester(row.semester),
      courseUnitYear: toCourseUnitYear(courseUnitYear),
    }
  })
}

/**
 * The admin's effective occurrence scope: direct `AdminOccurrence` rows plus
 * every occurrence of each course in their `AdminCourse` rows. A `SUPERUSER`
 * is unrestricted and gets every occurrence. An admin with no scope rows gets
 * an empty list, never a special error.
 */
export async function resolveAdminOccurrenceScope(
  client: DbClient,
  adminUserId: string,
): Promise<AdminOccurrenceScope> {
  const user = await client.orm.public.User.where({ id: adminUserId }).select('role').first()
  if (user?.role === 'SUPERUSER') {
    const rows = await client.orm.public.Occurrence.select(...OCCURRENCE_COLUMNS).all()
    return { unrestricted: true, occurrences: await withCourseUnitYear(client, rows) }
  }

  const [occurrenceLinks, courseLinks] = await Promise.all([
    client.orm.public.AdminOccurrence.where({ userId: adminUserId }).select('occurrenceId', 'occurrenceYear').all(),
    client.orm.public.AdminCourse.where({ userId: adminUserId }).select('courseId').all(),
  ])
  const courseIds = [...new Set(courseLinks.map((link) => link.courseId))]
  if (occurrenceLinks.length === 0 && courseIds.length === 0) {
    return { unrestricted: false, occurrences: [] }
  }

  const rows =
    courseIds.length > 0 && occurrenceLinks.length === 0
      ? await client.orm.public.Occurrence.where((occurrence) => occurrence.courseId.in(courseIds))
          .select(...OCCURRENCE_COLUMNS)
          .all()
      : occurrenceLinks.length > 0 && courseIds.length === 0
        ? await client.orm.public.Occurrence.where((occurrence) =>
            or(
              ...occurrenceLinks.map((link) =>
                and(occurrence.id.eq(link.occurrenceId), occurrence.year.eq(link.occurrenceYear)),
              ),
            ),
          )
            .select(...OCCURRENCE_COLUMNS)
            .all()
        : await client.orm.public.Occurrence.where((occurrence) =>
            or(
              occurrence.courseId.in(courseIds),
              ...occurrenceLinks.map((link) =>
                and(occurrence.id.eq(link.occurrenceId), occurrence.year.eq(link.occurrenceYear)),
              ),
            ),
          )
            .select(...OCCURRENCE_COLUMNS)
            .all()

  return { unrestricted: false, occurrences: await withCourseUnitYear(client, rows) }
}

export function occurrenceInAdminScope(
  scope: AdminOccurrenceScope,
  occurrenceId: number,
  occurrenceYear: number,
): boolean {
  return (
    scope.unrestricted ||
    scope.occurrences.some((occurrence) => occurrence.id === occurrenceId && occurrence.year === occurrenceYear)
  )
}
