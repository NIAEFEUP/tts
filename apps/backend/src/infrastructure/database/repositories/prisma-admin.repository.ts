import type { Course } from '@/domain/ports/course.repository'
import type { AdminOccurrence, AdminRepository } from '@/domain/ports/admin.repository'
import type { Db } from '@/infrastructure/database/prisma'

import { resolveAdminOccurrenceScope } from './admin-scope'
import { toCourseUnitSemester, toCourseUnitYear } from './course-unit-mapper'
import { loadCourses } from './course-mapper'

type DbLike = Pick<Db, 'orm'>

type ExplicitOccurrenceRow = {
  id: number
  year: number
  courseUnitId: number
  courseId: number
  semester: number
  ects: number
  url: string
  hash: string
}

async function loadExplicitOccurrences(db: DbLike, userId: string): Promise<ExplicitOccurrenceRow[]> {
  const links = await db.orm.public.AdminOccurrence.where({ userId }).all()
  if (links.length === 0) return []

  const scope = new Set(links.map((link) => `${link.occurrenceId}:${link.occurrenceYear}`))
  const occurrenceIds = [...new Set(links.map((link) => link.occurrenceId))]
  const candidates = await db.orm.public.Occurrence.where((occurrence) => occurrence.id.in(occurrenceIds)).all()
  return candidates.filter((occurrence) => scope.has(`${occurrence.id}:${occurrence.year}`))
}

async function hydrateAdminOccurrences(db: DbLike, occurrences: ExplicitOccurrenceRow[]): Promise<AdminOccurrence[]> {
  if (occurrences.length === 0) return []

  const courseUnitIds = [...new Set(occurrences.map((occurrence) => occurrence.courseUnitId))]
  const courseIds = [...new Set(occurrences.map((occurrence) => occurrence.courseId))]
  const [courseUnits, courses] = await Promise.all([
    db.orm.public.CourseUnit.where((unit) => unit.id.in(courseUnitIds))
      .select('id', 'acronym', 'name', 'courseUnitYear')
      .all(),
    db.orm.public.Course.where((course) => course.id.in(courseIds))
      .select('id', 'acronym')
      .all(),
  ])
  const courseUnitsById = new Map(courseUnits.map((unit) => [unit.id, unit] as const))
  const courseAcronymsById = new Map(courses.map((course) => [course.id, course.acronym] as const))

  return occurrences
    .map((occurrence) => {
      const courseUnit = courseUnitsById.get(occurrence.courseUnitId)
      if (!courseUnit) throw new Error(`Course unit ${occurrence.courseUnitId} not found`)
      const courseAcronym = courseAcronymsById.get(occurrence.courseId)
      if (courseAcronym === undefined) throw new Error(`Course ${occurrence.courseId} not found`)

      return {
        id: occurrence.id,
        courseUnitId: occurrence.courseUnitId,
        courseId: occurrence.courseId,
        year: occurrence.year,
        semester: toCourseUnitSemester(occurrence.semester),
        ects: occurrence.ects,
        url: occurrence.url,
        hash: occurrence.hash,
        acronym: courseUnit.acronym,
        name: courseUnit.name,
        courseUnitYear: toCourseUnitYear(courseUnit.courseUnitYear),
        courseAcronym,
      }
    })
    .sort((a, b) => b.year - a.year || a.id - b.id)
}

/**
 * The scope comes from `AdminCourse` and `AdminOccurrence`. A course scope
 * covers every occurrence of that course; an occurrence is matched by both id
 * and year. A SUPERUSER is unrestricted, and explicit rows still drive the
 * superuser scope editor.
 */
export function createAdminRepository({ db }: { db: Db }): AdminRepository {
  return {
    // GET /v1/admin/courses: courses in the admin's effective scope.
    // `loadCourses` already orders by acronym and attaches the faculties.
    async findCoursesByAdmin(userId): Promise<Course[]> {
      const user = await db.orm.public.User.where({ id: userId }).select('role').first()
      if (user?.role === 'SUPERUSER') return loadCourses(db)

      const links = await db.orm.public.AdminCourse.where({ userId }).all()
      if (links.length === 0) return []

      return loadCourses(db, { ids: links.map((link) => link.courseId) })
    },

    async findAssignedCoursesByAdmin(userId): Promise<Course[]> {
      const links = await db.orm.public.AdminCourse.where({ userId }).all()
      if (links.length === 0) return []

      return loadCourses(db, { ids: links.map((link) => link.courseId) })
    },

    // GET /v1/admin/occurrences: occurrences in the admin's effective scope.
    async findOccurrencesByAdmin(userId): Promise<AdminOccurrence[]> {
      const scope = await resolveAdminOccurrenceScope(db, userId)
      return hydrateAdminOccurrences(db, scope.occurrences)
    },

    async findAssignedOccurrencesByAdmin(userId): Promise<AdminOccurrence[]> {
      return hydrateAdminOccurrences(db, await loadExplicitOccurrences(db, userId))
    },

    async hasCourseScope(userId, courseId) {
      const user = await db.orm.public.User.where({ id: userId }).select('role').first()
      if (user?.role === 'SUPERUSER') return true

      const scope = await db.orm.public.AdminCourse.where({ userId, courseId }).select('courseId').first()
      return scope !== null
    },

    async hasOccurrenceScope(userId, occurrenceId, occurrenceYear) {
      const user = await db.orm.public.User.where({ id: userId }).select('role').first()
      if (user?.role === 'SUPERUSER') return true

      const occurrence = await db.orm.public.Occurrence.where({ id: occurrenceId, year: occurrenceYear })
        .select('courseId')
        .first()
      if (!occurrence) return false

      const [directScope, courseScope] = await Promise.all([
        db.orm.public.AdminOccurrence.where({ userId, occurrenceId, occurrenceYear }).select('occurrenceId').first(),
        db.orm.public.AdminCourse.where({ userId, courseId: occurrence.courseId }).select('courseId').first(),
      ])
      return directScope !== null || courseScope !== null
    },
  }
}
