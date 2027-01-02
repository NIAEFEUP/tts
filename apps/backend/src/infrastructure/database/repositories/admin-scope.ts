import { or } from '@prisma/orm-postgres/orm-client'

import type { UserRole } from '@/core/auth/user'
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

type OccurrenceLink = { occurrenceId: number; occurrenceYear: number }

/** An occurrence in the effective admin scope. */
export type AdminScopedOccurrence = {
  id: number
  year: number
  courseId: number
  courseUnitId: number
  semester: CourseUnitSemester
  ects: number
  url: string
  hash: string
}

/** An occurrence with its course unit's curricular year, for admin list filters. */
export type AdminScopedOccurrenceWithUnitYear = AdminScopedOccurrence & {
  courseUnitYear: CourseUnitYear
}

export type AdminOccurrenceScope = {
  /** A SUPERUSER sees and manages every occurrence, with or without scope rows. */
  unrestricted: boolean
  occurrences: AdminScopedOccurrence[]
}

const keyOf = (occurrence: { id: number; year: number }) => `${occurrence.id}:${occurrence.year}`

const toScopedOccurrence = (row: OccurrenceRow): AdminScopedOccurrence => ({
  ...row,
  semester: toCourseUnitSemester(row.semester),
})

/**
 * Attaches each occurrence's course-unit curricular year. Callers that only
 * need membership keys or raw occurrence ids skip this lookup.
 */
export async function withCourseUnitYear(
  client: DbClient,
  occurrences: AdminScopedOccurrence[],
): Promise<AdminScopedOccurrenceWithUnitYear[]> {
  if (occurrences.length === 0) return []

  const unitIds = [...new Set(occurrences.map((occurrence) => occurrence.courseUnitId))]
  const units = await client.orm.public.CourseUnit.where((unit) => unit.id.in(unitIds))
    .select('id', 'courseUnitYear')
    .all()
  const yearsById = new Map(units.map((unit) => [unit.id, unit.courseUnitYear] as const))

  return occurrences.map((occurrence) => {
    const courseUnitYear = yearsById.get(occurrence.courseUnitId)
    if (courseUnitYear === undefined) throw new Error(`Course unit ${occurrence.courseUnitId} not found`)

    return { ...occurrence, courseUnitYear: toCourseUnitYear(courseUnitYear) }
  })
}

async function loadScopeLinks(
  client: DbClient,
  adminUserId: string,
): Promise<{ occurrenceLinks: OccurrenceLink[]; courseIds: number[] }> {
  const [occurrenceLinks, courseLinks] = await Promise.all([
    client.orm.public.AdminOccurrence.where({ userId: adminUserId }).select('occurrenceId', 'occurrenceYear').all(),
    client.orm.public.AdminCourse.where({ userId: adminUserId }).select('courseId').all(),
  ])
  return {
    occurrenceLinks,
    courseIds: [...new Set(courseLinks.map((link) => link.courseId))],
  }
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
    return { unrestricted: true, occurrences: rows.map(toScopedOccurrence) }
  }

  const { occurrenceLinks, courseIds } = await loadScopeLinks(client, adminUserId)
  if (occurrenceLinks.length === 0 && courseIds.length === 0) {
    return { unrestricted: false, occurrences: [] }
  }

  const directKeys = new Set(occurrenceLinks.map((link) => `${link.occurrenceId}:${link.occurrenceYear}`))
  const directIds = [...new Set(occurrenceLinks.map((link) => link.occurrenceId))]
  const courseIdSet = new Set(courseIds)

  const rows =
    courseIds.length === 0
      ? await client.orm.public.Occurrence.where((occurrence) => occurrence.id.in(directIds))
          .select(...OCCURRENCE_COLUMNS)
          .all()
      : occurrenceLinks.length === 0
        ? await client.orm.public.Occurrence.where((occurrence) => occurrence.courseId.in(courseIds))
            .select(...OCCURRENCE_COLUMNS)
            .all()
        : await client.orm.public.Occurrence.where((occurrence) =>
            or(occurrence.courseId.in(courseIds), occurrence.id.in(directIds)),
          )
            .select(...OCCURRENCE_COLUMNS)
            .all()

  const scoped = rows.filter((row) => courseIdSet.has(row.courseId) || directKeys.has(`${row.id}:${row.year}`))
  return { unrestricted: false, occurrences: scoped.map(toScopedOccurrence) }
}

/**
 * Membership keys for callers that only need to filter rows they already have.
 * Returns `null` for a `SUPERUSER` (unrestricted) without loading occurrences.
 */
export async function findAdminScopedOccurrenceKeys(
  client: DbClient,
  adminUserId: string,
): Promise<Set<string> | null> {
  const user = await client.orm.public.User.where({ id: adminUserId }).select('role').first()
  if (user?.role === 'SUPERUSER') return null

  const { occurrenceLinks, courseIds } = await loadScopeLinks(client, adminUserId)
  const directKeys = occurrenceLinks.map((link) => `${link.occurrenceId}:${link.occurrenceYear}`)
  if (courseIds.length === 0) return new Set(directKeys)

  const directIds = [...new Set(occurrenceLinks.map((link) => link.occurrenceId))]
  const courseIdSet = new Set(courseIds)
  const rows =
    occurrenceLinks.length === 0
      ? await client.orm.public.Occurrence.where((occurrence) => occurrence.courseId.in(courseIds))
          .select('id', 'year', 'courseId')
          .all()
      : await client.orm.public.Occurrence.where((occurrence) =>
          or(occurrence.courseId.in(courseIds), occurrence.id.in(directIds)),
        )
          .select('id', 'year', 'courseId')
          .all()

  const directKeySet = new Set(directKeys)
  return new Set(
    rows.filter((row) => courseIdSet.has(row.courseId) || directKeySet.has(`${row.id}:${row.year}`)).map(keyOf),
  )
}

/**
 * Targeted yes/no membership check for decisions and locks. Checks the role
 * first and never loads the full occurrence catalog or course-unit years.
 */
export async function isOccurrenceInAdminScope(
  client: DbClient,
  adminUserId: string,
  occurrenceId: number,
  occurrenceYear: number,
  role?: UserRole | null,
): Promise<boolean> {
  const resolvedRole =
    role === undefined
      ? ((await client.orm.public.User.where({ id: adminUserId }).select('role').first())?.role ?? null)
      : role
  if (!resolvedRole) return false
  if (resolvedRole === 'SUPERUSER') return true

  const occurrence = await client.orm.public.Occurrence.where({ id: occurrenceId, year: occurrenceYear })
    .select('courseId')
    .first()
  if (!occurrence) return false

  const [directScope, courseScope] = await Promise.all([
    client.orm.public.AdminOccurrence.where({ userId: adminUserId, occurrenceId, occurrenceYear })
      .select('occurrenceId')
      .first(),
    client.orm.public.AdminCourse.where({ userId: adminUserId, courseId: occurrence.courseId })
      .select('courseId')
      .first(),
  ])
  return directScope !== null || courseScope !== null
}
