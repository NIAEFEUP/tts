import { normalizeNmec } from '@/core/auth/nmec'
import { mapWithConcurrency } from '@/core/utils/concurrency'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'
import { createSigarraSession } from './sigarra-session'

const SIGARRA_SCHEDULE_ENDPOINT = 'https://sigarra.up.pt/feup/pt/mob_hor_geral.estudante'

// Legacy kept only TP/PL sessions: the other lesson types may not carry a
// per-student class, or may carry a composed one ("1LEIC01+1LEIC02").
const TRACKED_LESSON_TYPES = new Set(['TP', 'PL'])

type Fetch = typeof fetch

type Semester = {
  /** First year of the academic year, e.g. 2025 for 2025/26. It is also the Occurrence year. */
  academicYear: number
  firstDay: Date
  lastDay: Date
}

const utcDate = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day))
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 24 * 60 * 60 * 1000)

function formatSigarraDate(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${date.getUTCFullYear()}${month}${day}`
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

export function createSigarraScheduleSync({
  username,
  password,
  fetch: fetchImpl = fetch,
  now = () => new Date(),
  concurrency = 4,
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
}): ScheduleSync {
  const session = createSigarraSession({ username, password, fetchImpl })

  return {
    async fetchEnrollments(nmec) {
      const semester = semesterFor(now())
      const student = normalizeNmec(nmec)

      // The endpoint returns only the week that contains `pv_semana_ini`
      // (see packages/sigarra/openapi.json). Walk every week of the semester
      // and union the classes, so a biweekly or part-term class cannot be
      // missed and then deleted by the replacement. Fan the weeks out with a
      // small bound: 26 sequential calls took ~3 minutes and exceeded the
      // proxy timeout, while the shared service account must not be hammered.
      const weekly = await mapWithConcurrency(semesterWeeks(semester), concurrency, async (week) => {
        const url = new URL(SIGARRA_SCHEDULE_ENDPOINT)
        url.searchParams.set('pv_codigo', student)
        url.searchParams.set('pv_semana_ini', formatSigarraDate(week))
        url.searchParams.set('pv_semana_fim', formatSigarraDate(addDays(week, 6)))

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
          if (!Number.isFinite(occurrenceId) || !className) {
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
