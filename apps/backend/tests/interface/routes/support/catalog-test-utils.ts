import { expect, it } from 'bun:test'

import type { AuthUser } from '@/core/auth/user'
import type { AdminOccurrence, AdminRepository } from '@/domain/ports/admin.repository'
import type { Course, CourseRepository } from '@/domain/ports/course.repository'
import type { ClassRepository, EnrolledStudent, ClassWithSlots } from '@/domain/ports/class.repository'
import type { CourseUnit, CourseUnitRepository } from '@/domain/ports/course-unit.repository'
import type { Faculty, FacultyRepository } from '@/domain/ports/faculty.repository'
import { isDecidableAdminEnrollmentRequest } from '@/domain/ports/admin-enrollment-request.repository'
import type {
  EnrollmentRequestAdminState,
  EnrollmentRequestOptionAdminState,
  EnrollmentRequestStatus,
} from '@/domain/ports/enrollment-request.repository'
import type { Occurrence, OccurrenceWithUnit, OccurrenceRepository } from '@/domain/ports/occurrence.repository'
import type {
  CourseExchangePeriod,
  ExchangePeriod,
  ExchangePeriodsRepository,
  NewExchangePeriod,
} from '@/domain/ports/exchange-period.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { Setting, SettingsRepository } from '@/domain/ports/settings.repository'
import type { ActiveTerm } from '@/domain/value-objects/active-term'
import type { ScheduleSlotDetails, SlotRepository } from '@/domain/ports/slot.repository'
import type { EnsureOccurrenceClasses } from '@/application/use-cases/catalog/ensure-occurrence-classes'
import type { CheckTermSchedules } from '@/application/use-cases/config/check-term-schedules'
import { createApp } from '@/main'
import type { App } from '@/main'
import { createFakeSessions } from './auth-test-utils'
import { FORBIDDEN_BODY, UNAUTHORIZED_BODY, createRequester, request } from './http-test-utils'
import type { HttpMethod } from './http-test-utils'

// Shared infrastructure for the catalog route tests (`courses`, `faculties`,
// and `course-units`).
//
// Drives the real app via `createApp().handle(request)` — no listener or
// database. The repository fakes owned by this module stand in for the
// database, so tests assert real HTTP behaviour: status codes, error bodies,
// and query validation. Auth fakes (user, session, cookies) come from
// `auth-test-utils`: `TEST_SESSION_TOKEN` is the only session the app
// recognises, and every request presents it unless told otherwise.
//
// Adding a catalog route group means adding its fixtures + fake repository here
// and defaulting it in `createCatalogApp`, so its test file stays assertions-only.
//
// Requests themselves go through `http-test-utils`, which owns the method, the
// JSON body, the cookie, and the response parsing for every route test.

export const COURSES: Course[] = [
  {
    id: 22841,
    acronym: 'L.EIC',
    name: 'Licenciatura em Engenharia Informática e Computação',
    courseType: 'L',
    year: 2025,
    url: 'https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_curso_id=22841',
    faculties: ['FEUP'],
  },
  {
    id: 22990,
    acronym: 'MAP',
    name: 'Mestrado em Avaliação e Políticas Públicas',
    courseType: 'M',
    year: 2025,
    url: 'https://sigarra.up.pt/fcup/pt/cur_geral.cur_view?pv_curso_id=22990',
    // A course shared by two faculties carries both.
    faculties: ['FCUP', 'FEUP'],
  },
  {
    id: 22201,
    acronym: 'L.EIC',
    name: 'Licenciatura em Engenharia Informática e Computação',
    courseType: 'L',
    year: 2024,
    url: 'https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_curso_id=22201',
    faculties: ['FEUP'],
  },
]

export const FACULTIES: Faculty[] = [
  { acronym: 'FCUP', name: 'Faculdade de Ciências' },
  { acronym: 'FEUP', name: 'Faculdade de Engenharia' },
]

/**
 * Builds a `ClassWithSlots` with the fields a roster test does not care about
 * already filled in. Mirrors `withCourseUnit` for occurrences, so custom class
 * fixtures stay short and cannot drift from the row shape.
 */
export function makeClass(overrides: Pick<ClassWithSlots, 'id' | 'name'> & Partial<ClassWithSlots>): ClassWithSlots {
  return {
    occurrenceId: 587177,
    occurrenceYear: 2025,
    vacancies: null,
    filteredTeachers: [],
    slots: [],
    ...overrides,
  }
}

export const CLASSES: ClassWithSlots[] = [
  makeClass({
    id: 501,
    name: '1LEIC01',
    vacancies: 25,
    filteredTeachers: [123, 124, 123],
    slots: [
      {
        id: 901,
        lessonType: 'TP',
        dayOfWeek: 2,
        startMinute: 540,
        durationMin: 120,
        location: 'B108',
        professors: [
          { id: 123, acronym: 'AS', name: 'Ana Silva' },
          { id: 124, acronym: null, name: null },
        ],
      },
      {
        id: 902,
        lessonType: 'T',
        dayOfWeek: 4,
        startMinute: 600,
        durationMin: 60,
        location: null,
        professors: [{ id: 123, acronym: 'AS', name: 'Ana Silva' }],
      },
    ],
  }),
  makeClass({ id: 502, occurrenceId: 587179, name: '2LEIC01' }),
  // Same occurrence id as 501, but a different academic year — Sigarra reuses
  // occurrence ids across years, so classes are keyed by (occurrenceId, year).
  makeClass({ id: 503, occurrenceYear: 2024, name: '1LEIC01', vacancies: 20 }),
]

export const CLASS_STUDENTS: Record<number, EnrolledStudent[]> = {
  501: [
    { id: '202012345', name: 'Ana Silva' },
    { id: '202054321', name: 'Bruno Costa' },
  ],
}

/**
 * Abstract course units. A unit belongs to a course; the same subject taught
 * in another course or year is a *different* unit row with its own id, and
 * only `OCCURRENCES` link a unit to the courses/years it is taught in.
 *
 * Course 22201 deliberately offers no units, and unit 44 has no occurrence.
 */
export const COURSE_UNITS: CourseUnit[] = [
  { id: 42, courseId: 22841, acronym: 'BD', name: 'Bases de Dados', courseUnitYear: 2 },
  { id: 43, courseId: 22841, acronym: 'COMP', name: 'Computação', courseUnitYear: 1 },
  { id: 44, courseId: 22990, acronym: 'BD', name: 'Bases de Dados', courseUnitYear: 3 },
]

/** Concrete occurrences: unit 42 is taught in two courses across two years. */
export const OCCURRENCES: Occurrence[] = [
  {
    id: 587177,
    courseUnitId: 42,
    courseId: 22841,
    year: 2025,
    semester: 1,
    ects: 6,
    url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587177',
    hash: 'hash-bd-2025',
  },
  {
    id: 587178,
    courseUnitId: 42,
    courseId: 22990,
    year: 2024,
    semester: 1,
    ects: 4,
    url: 'https://sigarra.up.pt/fcup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587178',
    hash: 'hash-bd-2024',
  },
  {
    id: 587179,
    courseUnitId: 43,
    courseId: 22841,
    year: 2025,
    semester: 2,
    ects: 6,
    url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587179',
    hash: 'hash-comp-2025',
  },
]

/** Periods of occurrence 587177/2025 (out of order) plus one of the same id in 2024. 587179/2025 repeats the September window; 587178/2024 has its own. */
export const EXCHANGE_PERIODS: ExchangePeriod[] = [
  {
    id: 'period-587177-2025-02',
    occurrenceId: 587177,
    occurrenceYear: 2025,
    startsAt: new Date('2026-02-01T00:00:00Z'),
    endsAt: new Date('2026-02-15T00:00:00Z'),
  },
  {
    // Lexicographically smaller than `period-587179-2025-09`, so this is the
    // representative id the course-level endpoint returns for the shared window.
    id: 'period-587177-2025-09',
    occurrenceId: 587177,
    occurrenceYear: 2025,
    startsAt: new Date('2025-09-01T00:00:00Z'),
    endsAt: new Date('2025-09-15T00:00:00Z'),
  },
  {
    id: 'period-587177-2024-09',
    occurrenceId: 587177,
    occurrenceYear: 2024,
    startsAt: new Date('2024-09-01T00:00:00Z'),
    endsAt: new Date('2024-09-15T00:00:00Z'),
  },
  {
    id: 'period-587179-2025-09',
    occurrenceId: 587179,
    occurrenceYear: 2025,
    startsAt: new Date('2025-09-01T00:00:00Z'),
    endsAt: new Date('2025-09-15T00:00:00Z'),
  },
  {
    id: 'period-587178-2024-10',
    occurrenceId: 587178,
    occurrenceYear: 2024,
    startsAt: new Date('2024-10-01T00:00:00Z'),
    endsAt: new Date('2024-10-15T00:00:00Z'),
  },
]

export type EnrollmentRequestFixture = {
  id: string
  occurrenceId: number
  occurrenceYear: number
  status: EnrollmentRequestStatus
  /** Request-level admin state; defaults to `UNTREATED`. */
  adminState?: EnrollmentRequestAdminState
  /** Option admin state; defaults to `UNTREATED`. */
  optionAdminState?: EnrollmentRequestOptionAdminState
  createdAt: Date
}

export const PENDING_PERIOD: ExchangePeriod = {
  id: 'period-587177-2026-11',
  occurrenceId: 587177,
  occurrenceYear: 2025,
  startsAt: new Date('2026-11-01T00:00:00Z'),
  endsAt: new Date('2026-12-01T00:00:00Z'),
}

export const PENDING_ENROLLMENT_REQUESTS: EnrollmentRequestFixture[] = [
  {
    id: 'request-pending-587177-2025',
    occurrenceId: 587177,
    occurrenceYear: 2025,
    status: 'PENDING',
    createdAt: new Date('2026-11-10T00:00:00Z'),
  },
]

/** Error bodies shared by every catalog route, so tests assert shapes, not literals. */
export { FORBIDDEN_BODY, UNAUTHORIZED_BODY, VALIDATION_ERROR_BODY } from './http-test-utils'

/** The catalog data both repository fakes are built from. */
export type CatalogFixtures = {
  courses?: Course[]
  faculties?: Faculty[]
  courseUnits?: CourseUnit[]
  occurrences?: Occurrence[]
  classes?: ClassWithSlots[]
  classStudents?: Record<number, EnrolledStudent[]>
  exchangePeriods?: ExchangePeriod[]
  enrollmentRequests?: EnrollmentRequestFixture[]
}

/** In-memory `ExchangePeriodsRepository` over `exchangePeriods` (defaults to `EXCHANGE_PERIODS`). */
export function createFakeExchangePeriodsRepository({
  exchangePeriods = EXCHANGE_PERIODS,
  occurrences = OCCURRENCES,
  enrollmentRequests = [],
}: CatalogFixtures = {}): ExchangePeriodsRepository {
  const periods = [...exchangePeriods]
  let nextId = 1

  const pendingBackedBy = (period: Pick<ExchangePeriod, 'occurrenceId' | 'occurrenceYear' | 'startsAt' | 'endsAt'>) =>
    enrollmentRequests.filter(
      (request) =>
        isDecidableAdminEnrollmentRequest({
          status: request.status,
          adminState: request.adminState ?? 'UNTREATED',
        }) &&
        (request.optionAdminState ?? 'UNTREATED') === 'UNTREATED' &&
        request.occurrenceId === period.occurrenceId &&
        request.occurrenceYear === period.occurrenceYear &&
        request.createdAt >= period.startsAt &&
        request.createdAt <= period.endsAt,
    )

  const overlaps = (occurrenceId: number, occurrenceYear: number, startsAt: Date, endsAt: Date, excludingId?: string) =>
    periods.some(
      (period) =>
        period.id !== excludingId &&
        period.occurrenceId === occurrenceId &&
        period.occurrenceYear === occurrenceYear &&
        period.startsAt < endsAt &&
        period.endsAt > startsAt,
    )

  const newPeriod = (input: NewExchangePeriod): ExchangePeriod => ({
    id: `period-${input.occurrenceId}-${input.occurrenceYear}-created-${nextId++}`,
    ...input,
  })

  return {
    async findById(id) {
      return periods.find((period) => period.id === id) ?? null
    },
    async findByOccurrence(occurrenceId, occurrenceYear) {
      // Same scope and order as the Prisma repository: occurrence
      // (id, year), chronological. `filter` returns a fresh array, so
      // sorting never mutates the fixture.
      return periods
        .filter((period) => period.occurrenceId === occurrenceId && period.occurrenceYear === occurrenceYear)
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    },
    async findByCourse(courseId) {
      // Same as the Prisma repository: join on (id, year) to the course's
      // occurrences, then collapse repeated windows to the smallest id.
      const windows = new Map<string, CourseExchangePeriod>()

      for (const period of periods) {
        const belongsToCourse = occurrences.some(
          (o) => o.id === period.occurrenceId && o.year === period.occurrenceYear && o.courseId === courseId,
        )
        if (!belongsToCourse) continue

        const key = `${period.startsAt.getTime()}:${period.endsAt.getTime()}`
        const seen = windows.get(key)
        if (seen === undefined || period.id < seen.id) {
          windows.set(key, { id: period.id, startsAt: period.startsAt, endsAt: period.endsAt })
        }
      }

      return [...windows.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    },
    async create(input) {
      const exists = occurrences.some((o) => o.id === input.occurrenceId && o.year === input.occurrenceYear)
      if (!exists) return { kind: 'not-found' }
      if (overlaps(input.occurrenceId, input.occurrenceYear, input.startsAt, input.endsAt)) return { kind: 'overlap' }

      const period = newPeriod(input)
      periods.push(period)
      return { kind: 'created', period }
    },
    async update(input) {
      const index = periods.findIndex(
        (period) =>
          period.id === input.id &&
          period.occurrenceId === input.occurrenceId &&
          period.occurrenceYear === input.occurrenceYear,
      )
      if (index === -1) return { kind: 'not-found' }
      if (overlaps(input.occurrenceId, input.occurrenceYear, input.startsAt, input.endsAt, input.id)) {
        return { kind: 'overlap' }
      }

      if (
        pendingBackedBy(periods[index]!).some(
          (request) => request.createdAt < input.startsAt || request.createdAt > input.endsAt,
        )
      ) {
        return { kind: 'pending-requests' }
      }

      const period = {
        id: input.id,
        occurrenceId: input.occurrenceId,
        occurrenceYear: input.occurrenceYear,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
      }
      periods[index] = period
      return { kind: 'updated', period }
    },
    async delete(input) {
      const index = periods.findIndex(
        (period) =>
          period.id === input.id &&
          period.occurrenceId === input.occurrenceId &&
          period.occurrenceYear === input.occurrenceYear,
      )
      if (index === -1) return { kind: 'not-found' }
      if (pendingBackedBy(periods[index]!).length > 0) return { kind: 'pending-requests' }

      const [period] = periods.splice(index, 1)
      return { kind: 'deleted', period: period! }
    },
    async createForCourse({ courseId, startsAt, endsAt }) {
      const courseOccurrences = occurrences.filter((occurrence) => occurrence.courseId === courseId)

      for (const occurrence of courseOccurrences) {
        if (overlaps(occurrence.id, occurrence.year, startsAt, endsAt)) {
          return { kind: 'overlap', occurrenceId: occurrence.id, occurrenceYear: occurrence.year }
        }
      }

      const created = courseOccurrences.map((occurrence) =>
        newPeriod({ occurrenceId: occurrence.id, occurrenceYear: occurrence.year, startsAt, endsAt }),
      )
      periods.push(...created)
      return { kind: 'created', periods: created }
    },
  }
}

/** In-memory `CourseRepository` over `courses` (defaults to `COURSES`). */
export function createFakeCourseRepository({ courses = COURSES }: CatalogFixtures = {}): CourseRepository {
  return {
    async findAll(filter = {}) {
      return courses.filter(
        (course) =>
          (filter.year === undefined || course.year === filter.year) &&
          (filter.faculty === undefined || course.faculties.includes(filter.faculty)),
      )
    },

    async findById(id) {
      return courses.find((course) => course.id === id) ?? null
    },
  }
}

/** In-memory `FacultyRepository` over `faculties`, backed by `courses` for the join. */
export function createFakeFacultyRepository({
  faculties = FACULTIES,
  courses = COURSES,
}: CatalogFixtures = {}): FacultyRepository {
  return {
    async findAll() {
      return faculties
    },

    async findByAcronym(acronym) {
      return faculties.find((faculty) => faculty.acronym === acronym) ?? null
    },

    async findCoursesByFaculty(acronym, year) {
      return courses.filter(
        (course) => course.faculties.includes(acronym) && (year === undefined || course.year === year),
      )
    },
  }
}

/** In-memory `CourseUnitRepository` over `courseUnits` (defaults to `COURSE_UNITS`). */
export function createFakeCourseUnitRepository({
  courseUnits = COURSE_UNITS,
}: CatalogFixtures = {}): CourseUnitRepository {
  return {
    async findById(id) {
      return courseUnits.find((unit) => unit.id === id) ?? null
    },

    async findByCourse(courseId) {
      // `filter` returns a fresh array, so sorting never mutates the fixture.
      return courseUnits.filter((unit) => unit.courseId === courseId).sort((a, b) => a.acronym.localeCompare(b.acronym))
    },
  }
}

/**
 * Join an occurrence with its course unit, mirroring the enriched shape the
 * Prisma repositories return from `findByCourse` / `findById`. Shared by the
 * fake repository and the assertions so the two cannot drift.
 */
export function withCourseUnit(occurrence: Occurrence, unit: CourseUnit): OccurrenceWithUnit {
  return {
    ...occurrence,
    acronym: unit.acronym,
    name: unit.name,
    courseUnitYear: unit.courseUnitYear,
  }
}

/** In-memory `OccurrenceRepository` over `occurrences` (defaults to `OCCURRENCES`). */
export function createFakeOccurrenceRepository({
  occurrences = OCCURRENCES,
  courseUnits = COURSE_UNITS,
}: CatalogFixtures = {}): OccurrenceRepository {
  // Join a course unit onto an occurrence, mirroring the enriched shape the
  // Prisma implementation returns from `findByCourse` / `findById`.
  const withUnit = (occurrence: Occurrence): OccurrenceWithUnit => {
    const unit = courseUnits.find((u) => u.id === occurrence.courseUnitId)
    if (!unit) throw new Error(`No CourseUnit for occurrence ${occurrence.id}`)

    return withCourseUnit(occurrence, unit)
  }

  return {
    async findByCourseUnit(courseUnitId) {
      // Newest year first, then by id — the order the Prisma repository uses.
      return occurrences
        .filter((occurrence) => occurrence.courseUnitId === courseUnitId)
        .sort((a, b) => b.year - a.year || a.id - b.id)
    },

    async findByCourse(courseId, filter = {}) {
      // `filter` returns a fresh array, so sorting never mutates the fixture.
      // Both year and semester live on the occurrence, so filtering is direct.
      return occurrences
        .filter((occurrence) => {
          if (occurrence.courseId !== courseId) return false
          if (filter.year !== undefined && occurrence.year !== filter.year) return false
          if (filter.semester !== undefined && occurrence.semester !== filter.semester) return false
          return true
        })
        .sort((a, b) => b.year - a.year || a.id - b.id)
        .map(withUnit)
    },

    async findById(id, year): Promise<OccurrenceWithUnit | null> {
      // Match on the composite primary key (id, year) — id alone is not unique
      // because Sigarra reuses occurrence ids across academic years.
      const occurrence = occurrences.find((o) => o.id === id && o.year === year)
      if (!occurrence) return null

      return withUnit(occurrence)
    },

    async findHashesByIds(ids) {
      return occurrences
        .filter(({ id }) => ids.includes(id))
        .sort((a, b) => a.id - b.id || b.year - a.year)
        .map(({ id, year, hash }) => ({ id, year, hash }))
    },

    async countForTerm(year, semester) {
      const matching = occurrences.filter((occurrence) => occurrence.year === year && occurrence.semester === semester)
      return {
        courses: new Set(matching.map((occurrence) => occurrence.courseId)).size,
        occurrences: matching.length,
        classesSynced: 0,
      }
    },
  }
}

export function createFakeClassRepository({
  classes = CLASSES,
  classStudents = CLASS_STUDENTS,
}: CatalogFixtures = {}): ClassRepository {
  return {
    async findByOccurrence(occurrenceId, occurrenceYear) {
      return classes
        .filter((classRow) => classRow.occurrenceId === occurrenceId && classRow.occurrenceYear === occurrenceYear)
        .sort((a, b) => a.id - b.id)
    },

    async findById(id) {
      return classes.find((classRow) => classRow.id === id) ?? null
    },

    async findStudentsByClassId(classId) {
      if (!classes.some((classRow) => classRow.id === classId)) return null
      return classStudents[classId] ?? []
    },

    async findStudentsByOccurrence(occurrenceId, occurrenceYear, options) {
      const excludeUserId = options?.excludeUserId

      const students = classes
        .filter((classRow) => classRow.occurrenceId === occurrenceId && classRow.occurrenceYear === occurrenceYear)
        .flatMap((classRow) =>
          (classStudents[classRow.id] ?? []).map((student) => ({
            id: student.id,
            name: student.name,
            classId: classRow.id,
            className: classRow.name,
          })),
        )
        .filter((student) => student.id !== excludeUserId)
        .sort(
          (a, b) => a.className.localeCompare(b.className) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        )

      // A student can hold several classes in one occurrence (T + TP), but the
      // picker lists people: keep the first class in the sorted order.
      const byId = new Map<string, (typeof students)[number]>()
      for (const student of students) {
        if (!byId.has(student.id)) byId.set(student.id, student)
      }

      return [...byId.values()]
    },
  }
}

export type OccurrenceKey = { id: number; year: number }

/**
 * Default route-test refresh: never touches Sigarra or Postgres even when the
 * developer's `.env` has Sigarra credentials configured.
 */
const inertClassesRefresh: EnsureOccurrenceClasses = async () => ({ status: 'missing' })

export type AdminScopeFixtures = {
  /** `AdminCourse` rows: user id → course ids. */
  courseScopes?: Record<string, number[]>
  /** `AdminOccurrence` rows: user id → `(id, year)` pairs. */
  occurrenceScopes?: Record<string, OccurrenceKey[]>
  /** Users whose role is SUPERUSER: they are unrestricted in effective scope. */
  superuserIds?: string[]
  courses?: Course[]
  occurrences?: Occurrence[]
  courseUnits?: CourseUnit[]
}

export function createFakeSlotRepository({ classes = CLASSES }: CatalogFixtures = {}): SlotRepository {
  function findSlot(id: number, classRows: ClassWithSlots[]): ScheduleSlotDetails | null {
    const memberships = classRows.flatMap((classRow) =>
      classRow.slots
        .filter((slot) => slot.id === id)
        .map((slot) => ({ slot, classReference: { id: classRow.id, name: classRow.name } })),
    )
    const first = memberships[0]
    if (!first) return null

    return {
      id: first.slot.id,
      lessonType: first.slot.lessonType,
      dayOfWeek: first.slot.dayOfWeek,
      startMinute: first.slot.startMinute,
      durationMin: first.slot.durationMin,
      location: first.slot.location,
      classes: memberships.map(({ classReference }) => classReference).sort((a, b) => a.id - b.id),
      professors: first.slot.professors,
    }
  }

  return {
    async findByOccurrence(occurrenceId, occurrenceYear) {
      const occurrenceClasses = classes.filter(
        (classRow) => classRow.occurrenceId === occurrenceId && classRow.occurrenceYear === occurrenceYear,
      )
      const slotIds = [...new Set(occurrenceClasses.flatMap((classRow) => classRow.slots.map((slot) => slot.id)))]
      return slotIds
        .sort((a, b) => a - b)
        .map((id) => findSlot(id, occurrenceClasses))
        .filter((slot): slot is ScheduleSlotDetails => slot !== null)
    },

    async findById(id) {
      return findSlot(id, classes)
    },

    async findProfessors(slotId) {
      // Same as the Prisma repository: null for an unknown slot, otherwise
      // the roster (empty when the slot has no professors).
      return findSlot(slotId, classes)?.professors ?? null
    },
  }
}

/** The active term the fake settings repository serves unless a test overrides it. */
export const ACTIVE_TERM: ActiveTerm = { year: 2026, semester: 1 }

/**
 * In-memory `SettingsRepository`. Stores rows in `store` (keyed by key) so a
 * test can assert what was written (including `updatedBy`); starts with
 * `activeTerm` seeded to `ACTIVE_TERM` unless `activeTerm` is explicitly null.
 */
export function createFakeSettingsRepository({
  activeTerm = ACTIVE_TERM,
}: {
  activeTerm?: ActiveTerm | null
} = {}): SettingsRepository & { store: Map<string, Setting> } {
  const store = new Map<string, Setting>()
  if (activeTerm !== null) {
    store.set('activeTerm', {
      key: 'activeTerm',
      value: JSON.stringify(activeTerm),
      updatedAt: new Date('2026-12-23T00:00:00Z'),
      updatedBy: null,
    })
  }

  return {
    store,
    async find(key) {
      const setting = store.get(key)
      return setting ? { ...setting } : null
    },
    async upsert(input) {
      const setting: Setting = {
        key: input.key,
        value: input.value,
        updatedAt: new Date(),
        updatedBy: input.updatedBy,
      }
      store.set(input.key, setting)
      return { ...setting }
    },
  }
}

export function createFakeAdminRepository({
  courseScopes = {},
  occurrenceScopes = {},
  superuserIds = [],
  courses = COURSES,
  occurrences = OCCURRENCES,
  courseUnits = COURSE_UNITS,
}: AdminScopeFixtures = {}): AdminRepository {
  const isSuperuser = (userId: string) => superuserIds.includes(userId)

  const assignedCourses = (userId: string) => {
    const ids = courseScopes[userId] ?? []
    return courses.filter((course) => ids.includes(course.id)).sort((a, b) => a.acronym.localeCompare(b.acronym))
  }

  const scopedOccurrences = (userId: string): Occurrence[] => {
    if (isSuperuser(userId)) return occurrences

    const direct = occurrenceScopes[userId] ?? []
    const courseIds = courseScopes[userId] ?? []
    return occurrences.filter(
      (occurrence) =>
        direct.some((key) => key.id === occurrence.id && key.year === occurrence.year) ||
        courseIds.includes(occurrence.courseId),
    )
  }

  const mapOccurrences = (rows: Occurrence[]): AdminOccurrence[] => {
    const result: AdminOccurrence[] = []
    for (const occurrence of rows) {
      const unit = courseUnits.find((u) => u.id === occurrence.courseUnitId)
      const course = courses.find((c) => c.id === occurrence.courseId)
      if (!unit || !course) continue

      result.push({ ...withCourseUnit(occurrence, unit), courseAcronym: course.acronym })
    }
    return result.sort((a, b) => b.year - a.year || a.id - b.id)
  }

  return {
    async findCoursesByAdmin(userId) {
      if (isSuperuser(userId)) {
        return [...courses].sort((a, b) => a.acronym.localeCompare(b.acronym))
      }
      return assignedCourses(userId)
    },

    async findAssignedCoursesByAdmin(userId) {
      return assignedCourses(userId)
    },

    async findOccurrencesByAdmin(userId) {
      return mapOccurrences(scopedOccurrences(userId))
    },

    async findAssignedOccurrencesByAdmin(userId) {
      const scope = occurrenceScopes[userId] ?? []
      return mapOccurrences(
        occurrences.filter((occurrence) =>
          scope.some((key) => key.id === occurrence.id && key.year === occurrence.year),
        ),
      )
    },

    async hasCourseScope(userId, courseId) {
      return isSuperuser(userId) || (courseScopes[userId] ?? []).includes(courseId)
    },

    async hasOccurrenceScope(userId, occurrenceId, occurrenceYear) {
      if (isSuperuser(userId)) return true
      if ((occurrenceScopes[userId] ?? []).some((key) => key.id === occurrenceId && key.year === occurrenceYear)) {
        return true
      }
      const occurrence = occurrences.find((row) => row.id === occurrenceId && row.year === occurrenceYear)
      return occurrence !== undefined && (courseScopes[userId] ?? []).includes(occurrence.courseId)
    },
  }
}

export type CatalogRepositories = CatalogFixtures &
  AdminScopeFixtures & {
    courseRepository?: CourseRepository
    courseUnitRepository?: CourseUnitRepository
    facultyRepository?: FacultyRepository
    occurrenceRepository?: OccurrenceRepository
    classRepository?: ClassRepository
    slotRepository?: SlotRepository
    sessionRepository?: SessionRepository
    exchangePeriodsRepository?: ExchangePeriodsRepository
    adminRepository?: AdminRepository
    settingsRepository?: SettingsRepository
    /** Schedule check hook for `POST /v1/admin/config/term/schedules/check`; `null` leaves it unconfigured. */
    termScheduleCheck?: CheckTermSchedules | null
    /** Lazy class-refresh hook for `GET /v1/occurrences/:id/classes`. */
    classesRefresh?: EnsureOccurrenceClasses
    /** Optional cold-read deadline override for refresh tests. */
    classesRefreshWaitMs?: number
    /** Signed-in user for this app. Defaults to `TEST_USER`; pass `ADMIN` for admin-only routes. */
    user?: AuthUser
  }

/**
 * Builds the app with the in-memory catalog and a signed-in session (as
 * `TEST_USER`, or as `user` when given). `courses`/`faculties`/`courseUnits`/
 * `occurrences` feed the repository fakes, so a custom course list and its
 * faculty join stay consistent; any repository can be overridden outright when
 * a test needs different behaviour, or omitted to use the fakes above.
 *
 * Returns the app (for raw `app.handle` calls) and `get`/`post`/`put`/`patch`/
 * `del` bound to it — a write test never has to build a `Request`.
 */
export function createCatalogApp({
  courses,
  faculties,
  courseUnits,
  occurrences,
  classes,
  classStudents,
  exchangePeriods,
  enrollmentRequests,
  courseScopes,
  occurrenceScopes,
  courseRepository,
  courseUnitRepository,
  facultyRepository,
  occurrenceRepository,
  classRepository,
  slotRepository,
  sessionRepository,
  exchangePeriodsRepository,
  adminRepository,
  settingsRepository,
  termScheduleCheck,
  classesRefresh,
  classesRefreshWaitMs,
  user,
}: CatalogRepositories = {}) {
  const fixtures: CatalogFixtures = {
    courses,
    faculties,
    courseUnits,
    occurrences,
    classes,
    classStudents,
    exchangePeriods,
    enrollmentRequests,
  }
  const app = createApp({
    repositories: {
      courseRepository: courseRepository ?? createFakeCourseRepository(fixtures),
      courseUnitRepository: courseUnitRepository ?? createFakeCourseUnitRepository(fixtures),
      facultyRepository: facultyRepository ?? createFakeFacultyRepository(fixtures),
      occurrenceRepository: occurrenceRepository ?? createFakeOccurrenceRepository(fixtures),
      classRepository: classRepository ?? createFakeClassRepository(fixtures),
      slotRepository: slotRepository ?? createFakeSlotRepository(fixtures),
      sessionRepository: sessionRepository ?? createFakeSessions(user),
      exchangePeriodsRepository: exchangePeriodsRepository ?? createFakeExchangePeriodsRepository(fixtures),
      settingsRepository: settingsRepository ?? createFakeSettingsRepository(),
      adminRepository:
        adminRepository ??
        createFakeAdminRepository({
          courseScopes,
          occurrenceScopes,
          superuserIds: user?.role === 'SUPERUSER' ? [user.id] : [],
          courses: courses ?? COURSES,
          occurrences: occurrences ?? OCCURRENCES,
          courseUnits: courseUnits ?? COURSE_UNITS,
        }),
    },
    classesRefresh: classesRefresh ?? inertClassesRefresh,
    checkTermSchedules: termScheduleCheck === undefined ? null : termScheduleCheck,
    classesRefreshWaitMs,
  })

  return { app, ...createRequester(app) }
}

/** A route the guard helpers register, with the method and body the route expects. */
export type GuardRequest = string | { method: HttpMethod; path: string; body?: unknown }

function normaliseGuardRequest(entry: GuardRequest) {
  return typeof entry === 'string' ? { method: 'GET' as HttpMethod, path: entry, body: undefined } : entry
}

/**
 * Registers the auth-guard tests every route group needs. For each entry, an
 * anonymous and a forged-session request must answer 401. Entries are either a
 * path (a GET) or `{ method, path, body }` for a mutating route. Call once
 * inside the file's `describe`, right after `createCatalogApp`; the titles name
 * the route so a failure points straight at it.
 */
export function registerCatalogAuthGuard(app: App, requests: GuardRequest[]) {
  for (const entry of requests) {
    const { method, path, body } = normaliseGuardRequest(entry)

    it(`${method} ${path} rejects an anonymous caller with a 401 unauthorized`, async () => {
      const { status, body: responseBody } = await request(app, path, { method, body, authenticated: false })

      expect(status).toBe(401)
      expect(responseBody).toEqual(UNAUTHORIZED_BODY)
    })

    it(`${method} ${path} rejects an unrecognised session cookie with a 401`, async () => {
      const { status, body: responseBody } = await request(app, path, { method, body, cookie: 'session=forged' })

      expect(status).toBe(401)
      expect(responseBody).toEqual(UNAUTHORIZED_BODY)
    })
  }
}

/**
 * Registers the admin-only variant: the app's own signed-in user must be a
 * non-admin, so pass the app built with the default `TEST_USER` and every
 * entry must answer 403. Pair with `createCatalogApp({ user: ADMIN })` in the
 * test that asserts the allowed path.
 */
export function registerAdminGuard(app: App, requests: GuardRequest[]) {
  for (const entry of requests) {
    const { method, path, body } = normaliseGuardRequest(entry)

    it(`${method} ${path} rejects a signed-in non-admin with a 403 forbidden`, async () => {
      const { status, body: responseBody } = await request(app, path, { method, body })

      expect(status).toBe(403)
      expect(responseBody).toEqual(FORBIDDEN_BODY)
    })
  }
}
