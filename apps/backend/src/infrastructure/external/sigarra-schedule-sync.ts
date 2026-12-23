import { normalizeNmec } from '@/core/auth/nmec'
import { mapWithConcurrency } from '@/core/utils/concurrency'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'
import { addDays, sigarraWeek, utcDate } from './sigarra-dates'
import { createSigarraSession } from './sigarra-session'
import {
  SIGARRA_STUDENT_SCHEDULE_PAGE,
  TRACKED_LESSON_TYPES,
  parseStudentCalendar,
  parseStudentCalendarPage,
  toScheduleEnrollments,
} from './sigarra-student-calendar'

const SIGARRA_SCHEDULE_ENDPOINT = 'https://sigarra.up.pt/feup/pt/mob_hor_geral.estudante'

type Fetch = typeof fetch

type Semester = {
  /** First year of the academic year, e.g. 2025 for 2025/26. It is also the Occurrence year. */
  academicYear: number
  firstDay: Date
  lastDay: Date
}

/**
 * The semester in session on `now`, from FEUP's academic calendar: the first
 * semester runs September–January, the second February–July. August is the
 * tail of the second semester (exams and holidays).
 *
 * This drives both the weeks fetched and `occurrenceYear`, so they can never
 * disagree about which academic year the student is in.
 */
export function semesterFor(now: Date): Semester {
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth() + 1

  if (month >= 9) {
    return { academicYear: year, firstDay: utcDate(year, 9, 1), lastDay: utcDate(year + 1, 1, 31) }
  }
  if (month === 1) {
    return { academicYear: year - 1, firstDay: utcDate(year - 1, 9, 1), lastDay: utcDate(year, 1, 31) }
  }
  return { academicYear: year - 1, firstDay: utcDate(year, 2, 1), lastDay: utcDate(year, 7, 31) }
}

/** One start date per week of the semester. The endpoint is weekly, so each call is one week. */
export function semesterWeeks(semester: Semester): Date[] {
  const weeks: Date[] = []
  for (let day = semester.firstDay; day <= semester.lastDay; day = addDays(day, 7)) weeks.push(day)
  return weeks
}

type SigarraScheduleItem = {
  ocorrencia_id: number
  turma_sigla: string
  tipo: string
}

/**
 * Read `horario` defensively. A body without the array is out of contract and
 * must fail the refresh: treating it as an empty schedule would replace the
 * student's enrollments with nothing.
 */
export function parseWeeklySchedule(body: unknown): SigarraScheduleItem[] {
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { horario?: unknown }).horario)) {
    throw new Error('Sigarra schedule response has no horario array')
  }
  return (body as { horario: SigarraScheduleItem[] }).horario
}

type ScheduleSource = 'auto' | 'calendar' | 'weekly'

/**
 * Reads the student's class assignments. The whole-semester calendar is the
 * primary source; the weekly walk is the fallback for out-of-contract calendar
 * responses, and can be pinned for tests.
 */
export function createSigarraScheduleSync({
  username,
  password,
  fetch: fetchImpl = fetch,
  now = () => new Date(),
  concurrency = 4,
  source = 'auto',
}: {
  /** Sigarra service account. Both login and the schedule read use it. */
  username: string
  password: string
  /** Injected in tests; defaults to the runtime `fetch`. */
  fetch?: Fetch
  /** Injected in tests; defaults to the current time. */
  now?: () => Date
  /**
   * Weekly schedule requests in flight. Bounded on purpose: the service
   * account is shared, but sequential calls over a full semester exceed the
   * proxy timeout in front of the API.
   */
  concurrency?: number
  /**
   * Where the class assignments come from. `auto` reads the whole-semester
   * calendar and falls back to the weekly walk; `calendar` and `weekly` pin
   * one source (tests use them to keep the two paths independent).
   */
  source?: ScheduleSource
}): ScheduleSync {
  const session = createSigarraSession({ username, password, fetchImpl })

  /**
   * The whole-semester calendar: one page read for the class allow-list and
   * one events read. This is the primary path because the weekly walk makes 22
   * calls of ~7.5 s each.
   */
  async function fetchCalendarEnrollments(student: string, semester: Semester): Promise<ScheduleEnrollment[]> {
    // The page only renders the calendar container when a period is selected.
    // September starts the 1st semester and February the 2nd; the URL it embeds
    // covers every period, so the selected term does not narrow the events read.
    const term = semester.firstDay.getUTCMonth() + 1 === 9 ? 1 : 2
    const pageUrl = new URL(SIGARRA_STUDENT_SCHEDULE_PAGE)
    pageUrl.searchParams.set('pv_num_unico', student)
    pageUrl.searchParams.set('pv_ano_lectivo', String(semester.academicYear))
    pageUrl.searchParams.set('pv_periodos', String(term))

    const page = await session.get(pageUrl)
    if (!page.ok) throw new Error(`Sigarra student schedule page returned ${page.status}`)

    const calendar = parseStudentCalendarPage(await page.text())
    if (!calendar) throw new Error('Sigarra student schedule page has no calendar source URL')

    const response = await session.get(calendar.url)
    if (!response.ok) throw new Error(`Sigarra student calendar returned ${response.status}`)

    return toScheduleEnrollments(parseStudentCalendar(await response.json()), semester, calendar.allowedClasses)
  }

  /**
   * The weekly fallback. The endpoint returns only the week that contains
   * `pv_semana_ini` (see packages/sigarra/openapi.json), so every week of the
   * semester is walked and the classes are unioned. Kept for the rare case
   * where the calendar page or events payload is out of contract.
   *
   * A transient calendar failure (including its 10 s timeout) also lands here,
   * so that request can exceed the proxy timeout like the old path did.
   * Correctness is preserved; the in-contract path stays fast.
   */
  async function fetchWeeklyEnrollments(student: string, semester: Semester): Promise<ScheduleEnrollment[]> {
    const weekly = await mapWithConcurrency(semesterWeeks(semester), concurrency, async (week) => {
      const url = new URL(SIGARRA_SCHEDULE_ENDPOINT)
      const { start, end } = sigarraWeek(week)
      url.searchParams.set('pv_codigo', student)
      url.searchParams.set('pv_semana_ini', start)
      url.searchParams.set('pv_semana_fim', end)

      const response = await session.get(url)
      if (!response.ok) throw new Error(`Sigarra schedule returned ${response.status}`)

      const enrollments: ScheduleEnrollment[] = []
      for (const item of parseWeeklySchedule(await response.json())) {
        // An item without a lesson type cannot be classified. Dropping it
        // silently would let a Sigarra contract change clear enrollments
        // while the refresh still reports success. Blank and whitespace-only
        // values are out of contract too, so they fail the same way.
        const lessonType = typeof item.tipo === 'string' ? item.tipo.trim() : ''
        if (!lessonType) {
          throw new Error('Sigarra schedule item has no lesson type')
        }
        if (!TRACKED_LESSON_TYPES.has(lessonType)) continue

        // A tracked assignment must carry a usable class. The schema allows
        // an empty `turma_sigla`, and `occurrencia_id` can arrive as a
        // non-number; either way the assignment cannot be resolved, so the
        // whole refresh fails and the current rows stay untouched.
        const occurrenceId = Number(item.ocorrencia_id)
        const turmaSigla = typeof item.turma_sigla === 'string' ? item.turma_sigla : ''
        const className = turmaSigla.split('+')[0]?.trim()
        if (!Number.isInteger(occurrenceId) || occurrenceId <= 0 || !className) {
          throw new Error(`Sigarra ${lessonType} assignment has no usable occurrence id or class name`)
        }

        enrollments.push({ occurrenceId, occurrenceYear: semester.academicYear, className })
      }

      return enrollments
    })

    const unique = new Map<string, ScheduleEnrollment>()
    for (const week of weekly) {
      for (const enrollment of week) {
        unique.set(`${enrollment.occurrenceId}:${enrollment.className}`, enrollment)
      }
    }

    return [...unique.values()]
  }

  return {
    async fetchEnrollments(nmec) {
      const semester = semesterFor(now())
      const student = normalizeNmec(nmec)

      if (source === 'weekly') return fetchWeeklyEnrollments(student, semester)

      try {
        return await fetchCalendarEnrollments(student, semester)
      } catch (error) {
        if (source === 'calendar') throw error

        console.warn('Sigarra calendar sync failed; falling back to the weekly schedule walk:', error)
        return fetchWeeklyEnrollments(student, semester)
      }
    },
  }
}

/**
 * Default when no Sigarra service account is configured. Refusing the refresh
 * is safer than replacing rows with a canned or empty set; tests and local
 * setups inject a mock explicitly.
 */
export function createUnconfiguredScheduleSync(): ScheduleSync {
  return {
    fetchEnrollments: async () => {
      throw new Error('Schedule sync is not configured (either SIGARRA_USERNAME or SIGARRA_PASSWORD is missing)')
    },
  }
}
