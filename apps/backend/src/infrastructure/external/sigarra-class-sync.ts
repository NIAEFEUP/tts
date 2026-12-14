import type {
  CatalogClassSource,
  OccurrenceSchedule,
  SyncedLesson,
  SyncedProfessor,
} from '@/domain/ports/catalog-class-sync'
import { addDays, sigarraWeek, utcDate } from './sigarra-dates'
import { createSigarraSession } from './sigarra-session'

const SIGARRA_COURSE_UNIT_SCHEDULE_ENDPOINT = 'https://sigarra.up.pt/feup/pt/mob_hor_geral.ucurr'

/**
 * Two representative weeks per semester — one early, one late. A single week
 * can miss a part-term or alternating-week class entirely; the weeks are
 * merged so the later sample supersedes a class's changed lessons while
 * earlier-only classes and lesson types are kept.
 *
 * The weeks are fixed (not "today") so re-running the command asks Sigarra the
 * same question and stays idempotent. The offsets count from the first day of
 * the semester (September 1st / February 1st), far enough in for the first-week
 * intro sessions to have settled.
 */
const SYNC_WEEK_OFFSETS = [5, 11] as const

export function syncWeeksFor(academicYear: number, semester: 1 | 2): Array<{ start: string; end: string }> {
  const firstDay = semester === 1 ? utcDate(academicYear, 9, 1) : utcDate(academicYear + 1, 2, 1)
  return SYNC_WEEK_OFFSETS.map((weeks) => sigarraWeek(addDays(firstDay, weeks * 7)))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** `doc_codigo` arrives as a numeric string; a missing or unusable code is not a professor row. */
function professorId(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function parseClasses(item: Record<string, unknown>): string[] {
  const names: string[] = []
  if (Array.isArray(item.turmas)) {
    for (const turma of item.turmas) {
      if (!isRecord(turma)) continue
      const name = nonEmptyString(turma.turma_sigla)
      if (name && !names.includes(name)) names.push(name)
    }
  }

  // Defensive fallback for payloads where `turmas` is absent: the lesson's own
  // `turma_sigla` may describe a composed class ("1LEIC01+1LEIC02").
  if (names.length === 0) {
    const composed = nonEmptyString(item.turma_sigla)
    if (composed) {
      for (const part of composed.split('+')) {
        const name = part.trim()
        if (name && !names.includes(name)) names.push(name)
      }
    }
  }

  return names
}

function parseProfessors(item: Record<string, unknown>): SyncedProfessor[] {
  const docentes = Array.isArray(item.docentes) ? item.docentes : []
  const combinedAcronym = nonEmptyString(item.doc_sigla)
  const acronyms = combinedAcronym?.split('+').map((value) => value.trim()) ?? []

  // Sigarra's `doc_sigla` can list several acronyms for a composed lesson, but
  // their order does not reliably match `docentes` (a solo lesson later gives
  // the real value). Only a single professor on the lesson can be mapped with
  // confidence; for a composed roster the acronym stays null rather than
  // assigning a colleague's initials to the wrong person.
  const acronym = docentes.length === 1 && acronyms.length === 1 ? acronyms[0]! : null

  const professors: SyncedProfessor[] = []
  for (const docente of docentes) {
    if (!isRecord(docente)) continue
    const id = professorId(docente.doc_codigo)
    if (id === null) continue

    const professor = { id, acronym, name: nonEmptyString(docente.doc_nome) }
    const existing = professors.find((candidate) => candidate.id === id)
    if (existing) {
      existing.acronym ??= professor.acronym
      existing.name ??= professor.name
    } else {
      professors.push(professor)
    }
  }

  return professors
}

const lessonKey = (lesson: SyncedLesson) =>
  [
    lesson.lessonType,
    lesson.dayOfWeek,
    lesson.startMinute,
    lesson.durationMin,
    [...lesson.classNames].sort().join('+'),
  ].join('|')

const lessonOrder = (a: SyncedLesson, b: SyncedLesson) =>
  a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute || a.id - b.id

/** Collapses duplicate entries for the same weekly lesson onto the smallest `aula_id`. */
function collapseLessons(lessons: Iterable<SyncedLesson>): OccurrenceSchedule {
  const byContent = new Map<string, SyncedLesson>()
  for (const lesson of lessons) {
    const key = lessonKey(lesson)
    const existing = byContent.get(key)
    if (!existing || lesson.id < existing.id) byContent.set(key, lesson)
  }

  return { lessons: [...byContent.values()].sort(lessonOrder) }
}

/**
 * Merges several weekly payloads into one occurrence schedule.
 *
 * The later sample wins for each class's lesson type it still reports: when a
 * class's lesson changed between the two weeks (e.g. two PL lessons merged
 * into one longer one, or the slot moved), the earlier version must not stay
 * as an overlapping ghost slot. A lesson type the later sample no longer
 * reports for a class is part-term (e.g. a first-half-only PL next to a
 * full-semester T) and its earlier lessons are kept, as is any class that
 * only appears in an earlier week. Collapsing by content afterwards removes
 * exact duplicates shared by both samples.
 */
export function mergeOccurrenceSchedules(schedules: readonly OccurrenceSchedule[]): OccurrenceSchedule {
  if (schedules.length === 0) return { lessons: [] }

  const latest = schedules[schedules.length - 1]!
  const latestTypesByClass = new Map<string, Set<string>>()
  for (const lesson of latest.lessons) {
    for (const name of lesson.classNames) {
      const types = latestTypesByClass.get(name) ?? new Set<string>()
      types.add(lesson.lessonType)
      latestTypesByClass.set(name, types)
    }
  }

  const earlier = schedules
    .slice(0, -1)
    .flatMap((schedule) => schedule.lessons)
    // Apply the precedence per class and lesson type, not per whole lesson: a
    // composed lesson (A + B) whose class A moved keeps its slot for B only,
    // while a part-term lesson of another type survives even when its class is
    // still reported later.
    .map((lesson) => {
      const remaining = lesson.classNames.filter((name) => !latestTypesByClass.get(name)?.has(lesson.lessonType))
      if (remaining.length === 0) return null
      return remaining.length === lesson.classNames.length ? lesson : { ...lesson, classNames: remaining }
    })
    .filter((lesson): lesson is SyncedLesson => lesson !== null)

  // A split earlier lesson can retain an aula_id the later sample reports for
  // another class (the aula row persists while its turmas change), so folding
  // the remaining class associations into the later lesson keeps every lesson
  // id unique; the later sample's slot details win for that id.
  const byId = new Map<number, SyncedLesson>()
  const mergeInto = (lesson: SyncedLesson) => {
    const existing = byId.get(lesson.id)
    if (!existing) {
      byId.set(lesson.id, { ...lesson, classNames: [...lesson.classNames] })
      return
    }
    existing.classNames = [...new Set([...existing.classNames, ...lesson.classNames])]
  }
  for (const lesson of latest.lessons) mergeInto(lesson)
  for (const lesson of earlier) mergeInto(lesson)

  return collapseLessons(byId.values())
}

/**
 * Maps one `mob_hor_geral.ucurr` weekly payload onto the local model.
 *
 * Sigarra's `dia` is 1 = Sunday … 7 = Saturday and `hora_inicio` is seconds
 * since midnight, while `aula_duracao` is hours; the local contract stores
 * 0 = Sunday and minutes for both. The conversion belongs here, never in a
 * query.
 *
 * A malformed lesson fails the occurrence instead of being skipped: silently
 * dropping it would leave a class with an incomplete timetable while the
 * command still reported success. Duplicate entries for the same weekly lesson
 * are collapsed onto the smallest `aula_id`, so re-runs do not add a second
 * slot.
 */
export function parseOccurrenceSchedule(body: unknown, occurrenceId: number): OccurrenceSchedule {
  if (!isRecord(body) || !Array.isArray(body.horario)) {
    throw new Error('Sigarra course-unit schedule response has no horario array')
  }

  const lessons: SyncedLesson[] = []

  for (const raw of body.horario) {
    if (!isRecord(raw)) throw new Error('Sigarra course-unit schedule item is not an object')

    const itemOccurrenceId = finiteNumber(raw.ocorrencia_id)
    if (itemOccurrenceId === null) throw new Error('Sigarra course-unit schedule item has no occurrence id')
    if (itemOccurrenceId !== occurrenceId) continue

    const id = finiteNumber(raw.aula_id)
    if (id === null || !Number.isInteger(id) || id <= 0) {
      throw new Error(`Sigarra lesson of occurrence ${occurrenceId} has no usable aula_id`)
    }

    const lessonType = nonEmptyString(raw.tipo)
    if (!lessonType) throw new Error(`Sigarra lesson ${id} has no lesson type`)

    const dia = finiteNumber(raw.dia)
    if (dia === null || !Number.isInteger(dia) || dia < 1 || dia > 7) {
      throw new Error(`Sigarra lesson ${id} has an invalid dia: ${String(raw.dia)}`)
    }

    const startSeconds = finiteNumber(raw.hora_inicio)
    if (startSeconds === null || startSeconds < 0 || startSeconds >= 24 * 60 * 60) {
      throw new Error(`Sigarra lesson ${id} has an invalid hora_inicio: ${String(raw.hora_inicio)}`)
    }

    const durationHours = finiteNumber(raw.aula_duracao)
    if (durationHours === null || durationHours <= 0) {
      throw new Error(`Sigarra lesson ${id} has an invalid aula_duracao: ${String(raw.aula_duracao)}`)
    }

    const classNames = parseClasses(raw)
    if (classNames.length === 0) {
      throw new Error(`Sigarra lesson ${id} is not attached to any class`)
    }

    const salas = Array.isArray(raw.salas) ? raw.salas : []
    const firstRoom = salas.find(isRecord)
    const location = nonEmptyString(raw.sala_sigla) ?? (firstRoom ? nonEmptyString(firstRoom.espaco_nome) : null)

    const lesson: SyncedLesson = {
      id,
      lessonType,
      dayOfWeek: dia - 1,
      startMinute: Math.round(startSeconds / 60),
      durationMin: Math.round(durationHours * 60),
      location,
      classNames,
      professors: parseProfessors(raw),
    }

    lessons.push(lesson)
  }

  return collapseLessons(lessons)
}

export function createSigarraClassSync({
  username,
  password,
  fetch: fetchImpl = fetch,
}: {
  /** Sigarra service account. Both login and the schedule reads use it. */
  username: string
  password: string
  /** Injected in tests; defaults to the runtime `fetch`. */
  fetch?: typeof fetch
}): CatalogClassSource {
  const session = createSigarraSession({ username, password, fetchImpl })

  return {
    async fetchSchedule(occurrence) {
      const weeks = syncWeeksFor(occurrence.year, occurrence.semester)

      // Fetch both samples concurrently. If either week fails, fail the whole
      // occurrence: syncing a partial answer would prune lessons that only the
      // failed week would have confirmed.
      const schedules = await Promise.all(
        weeks.map(async (week) => {
          const url = new URL(SIGARRA_COURSE_UNIT_SCHEDULE_ENDPOINT)
          url.searchParams.set('pv_ocorrencia_id', String(occurrence.id))
          url.searchParams.set('pv_semana_ini', week.start)
          url.searchParams.set('pv_semana_fim', week.end)

          const response = await session.get(url)
          if (!response.ok) {
            throw new Error(
              `Sigarra course-unit schedule for occurrence ${occurrence.id} (week ${week.start}) returned ${response.status}`,
            )
          }

          return parseOccurrenceSchedule(await response.json(), occurrence.id)
        }),
      )

      return mergeOccurrenceSchedules(schedules)
    },
  }
}
