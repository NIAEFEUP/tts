import type {
  CatalogClassSource,
  OccurrenceSchedule,
  SyncedLesson,
  SyncedProfessor,
} from '@/domain/ports/catalog-class-sync'
import { createSigarraSession } from './sigarra-session'

/**
 * Sigarra's official calendar API, hit by its own course-unit timetable page.
 * Unlike the FEUP-only mobile schedule endpoint, it is faculty-scoped and
 * accessible for every faculty with the shared service account.
 */
const SIGARRA_CALENDAR_EVENTS_ENDPOINT = 'https://sigarra.up.pt/calendarios-api/api/v1/events'

/**
 * The calendar API takes the same period list Sigarra's own course-unit
 * timetable page puts in its `data-evt-source-url` for each semester.
 */
const CALENDAR_PERIODS_BY_SEMESTER = {
  1: [1, 2, 4, 5, 8],
  2: [1, 3, 6, 7, 8],
} as const

const lessonOrder = (a: SyncedLesson, b: SyncedLesson) =>
  a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute || a.id - b.id

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function positiveInteger(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

function parseClock(value: unknown): number | null {
  const text = nonEmptyString(value)
  if (!text) return null

  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text)
  if (!match) return null

  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null
  return hours * 60 + minutes
}

function parseDateOnly(value: unknown): string | null {
  const text = nonEmptyString(value)
  const match = text ? /^(\d{4})-(\d{2})-(\d{2})/.exec(text) : null
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== `${match[1]}-${match[2]}-${match[3]}`) {
    return null
  }

  return `${match[1]}-${match[2]}-${match[3]}`
}

function dayOfWeekFromDate(value: unknown): number | null {
  const dateOnly = parseDateOnly(value)
  if (!dateOnly) return null

  const [year, month, day] = dateOnly.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay()
}

function parseClasses(raw: Record<string, unknown>, eventId: number): string[] {
  if (!Array.isArray(raw.classes)) {
    throw new Error(`Sigarra calendar event ${eventId} has no classes array`)
  }

  const names: string[] = []
  for (const entry of raw.classes) {
    if (!isRecord(entry)) {
      throw new Error(`Sigarra calendar event ${eventId} has an invalid class entry`)
    }
    const name = nonEmptyString(entry.name) ?? nonEmptyString(entry.acronym)
    if (!name) {
      throw new Error(`Sigarra calendar event ${eventId} has a class entry without a name`)
    }
    if (!names.includes(name)) names.push(name)
  }
  return names
}

function professorId(raw: Record<string, unknown>): number | null {
  const url = nonEmptyString(raw.sigarra_url)
  if (url) {
    try {
      const fromUrl = positiveInteger(new URL(url).searchParams.get('p_codigo'))
      if (fromUrl !== null) return fromUrl
    } catch {
      // Fall through to the numeric prefix in the display name.
    }
  }

  const name = nonEmptyString(raw.name)
  const match = name ? /^(\d+)\s*-\s*/.exec(name) : null
  return match ? positiveInteger(match[1]) : null
}

function professorName(raw: Record<string, unknown>): string | null {
  const name = nonEmptyString(raw.name)
  if (!name) return null
  return nonEmptyString(name.replace(/^\d+\s*-\s*/, ''))
}

function parseProfessors(raw: Record<string, unknown>, eventId: number): SyncedProfessor[] {
  if (!Array.isArray(raw.persons)) {
    throw new Error(`Sigarra calendar event ${eventId} has no persons array`)
  }

  const professors: SyncedProfessor[] = []
  for (const person of raw.persons) {
    if (!isRecord(person)) {
      throw new Error(`Sigarra calendar event ${eventId} has an invalid person entry`)
    }
    if (!nonEmptyString(person.name) && !nonEmptyString(person.acronym) && !nonEmptyString(person.sigarra_url)) {
      throw new Error(`Sigarra calendar event ${eventId} has an invalid person entry`)
    }

    const id = professorId(person)
    if (id === null) continue

    const professor = {
      id,
      acronym: nonEmptyString(person.acronym),
      name: professorName(person),
    }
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

function parseLocation(raw: Record<string, unknown>, eventId: number): string | null {
  if (!Array.isArray(raw.rooms)) {
    throw new Error(`Sigarra calendar event ${eventId} has no rooms array`)
  }

  let location: string | null = null
  for (const room of raw.rooms) {
    if (!isRecord(room)) {
      throw new Error(`Sigarra calendar event ${eventId} has an invalid room entry`)
    }
    const name = nonEmptyString(room.name) ?? nonEmptyString(room.acronym)
    if (!name) {
      throw new Error(`Sigarra calendar event ${eventId} has an invalid room entry`)
    }
    location ??= name
  }
  return location
}

function eventMatchesOccurrence(raw: Record<string, unknown>, occurrenceId: number, eventId: number): boolean {
  if (!Array.isArray(raw.ucs) || raw.ucs.length === 0) {
    throw new Error(`Sigarra calendar event ${eventId} has no course units`)
  }
  const ids = raw.ucs.map((unit) => {
    if (!isRecord(unit)) {
      throw new Error(`Sigarra calendar event ${eventId} has a malformed course unit`)
    }
    const id = positiveInteger(unit.sigarra_id)
    if (id === null) {
      throw new Error(`Sigarra calendar event ${eventId} has a course unit without an id`)
    }
    return id
  })
  return ids.includes(occurrenceId)
}

/**
 * Maps Sigarra's calendar events for one occurrence onto the weekly schedule
 * model. The API returns one row per calendar occurrence (one per actual
 * week), each carrying the same event `id`; those rows collapse onto one
 * weekly lesson. Event ids are stable across syncs and are reused as the local
 * slot id.
 *
 * Sigarra keeps past events in the calendar response and marks schedule or
 * room changes by ending the old event and starting a new one. An event that
 * ends before a later event for the same class and lesson type starts, or a
 * one-day event sharing the first day of a longer event, is a superseded
 * snapshot (e.g. a first-week room change), not an extra weekly slot, so it is
 * dropped or loses the class the later event covers.
 */
export function parseCalendarOccurrenceSchedule(body: unknown, occurrenceId: number): OccurrenceSchedule {
  if (!isRecord(body) || !Array.isArray(body.data)) {
    throw new Error('Sigarra calendar schedule response has no data array')
  }

  const byId = new Map<number, { start: string; firstDate: string; lastDate: string; lesson: SyncedLesson }>()

  for (const raw of body.data) {
    if (!isRecord(raw)) throw new Error('Sigarra calendar schedule item is not an object')

    const id = positiveInteger(raw.id)
    if (id === null) throw new Error(`Sigarra calendar event of occurrence ${occurrenceId} has no usable id`)

    if (!isRecord(raw.state) || typeof raw.state.code !== 'string') {
      throw new Error(`Sigarra calendar event ${id} has no valid publication state`)
    }
    if (raw.state.code !== 'P') continue
    if (!eventMatchesOccurrence(raw, occurrenceId, id)) continue

    const typology = isRecord(raw.typology) ? raw.typology : null
    const lessonType = typology ? nonEmptyString(typology.acronym) : null
    if (!lessonType) throw new Error(`Sigarra calendar event ${id} has no typology`)

    const startMinute = parseClock(raw.hour_start) ?? parseClock(nonEmptyString(raw.start)?.slice(11))
    if (startMinute === null) throw new Error(`Sigarra calendar event ${id} has an invalid start time`)

    const endMinute = parseClock(raw.hour_end) ?? parseClock(nonEmptyString(raw.end)?.slice(11))
    if (endMinute === null || endMinute <= startMinute) {
      throw new Error(`Sigarra calendar event ${id} has an invalid end time`)
    }

    const start = nonEmptyString(raw.start)
    const dayOfWeek = dayOfWeekFromDate(start)
    if (!start || dayOfWeek === null) throw new Error(`Sigarra calendar event ${id} has an invalid start date`)

    // Dates are strictly validated: a missing, malformed, or reversed range
    // fails the whole occurrence refresh instead of skipping the event, so a
    // Sigarra contract change cannot silently drop a class. One odd event can
    // therefore stop the update for the whole course until Sigarra fixes it.
    const firstDate = parseDateOnly(raw.first_date)
    if (!firstDate) throw new Error(`Sigarra calendar event ${id} has an invalid first date`)
    const lastDate = parseDateOnly(raw.last_date)
    if (!lastDate) throw new Error(`Sigarra calendar event ${id} has an invalid last date`)
    if (lastDate < firstDate) throw new Error(`Sigarra calendar event ${id} has an invalid date range`)

    const classNames = parseClasses(raw, id)
    if (classNames.length === 0) throw new Error(`Sigarra calendar event ${id} is not attached to any class`)

    const location = parseLocation(raw, id)

    // The API emits one row per date with the same id and metadata; if an
    // event's details ever change mid-semester, the chronologically latest
    // row wins regardless of response order.
    const existing = byId.get(id)
    if (!existing || start > existing.start) {
      byId.set(id, {
        start,
        firstDate,
        lastDate,
        lesson: {
          id,
          lessonType,
          dayOfWeek,
          startMinute,
          durationMin: endMinute - startMinute,
          location,
          classNames,
          professors: parseProfessors(raw, id),
        },
      })
    }
  }

  // This rule intentionally treats any later event of the same class and
  // lesson type as a replacement, even if the ranges do not overlap and could
  // look like separate part-term sessions. Sigarra uses a new event id when a
  // session changes slot or room; if it ever schedules two genuine sequential
  // sessions of the same type for one class, only the later one would remain.
  // Equal endpoints only count for a one-day event superseded by a longer
  // event starting on that day; other shared-endpoint overlaps keep both.
  const events = [...byId.values()]
  const lessons: SyncedLesson[] = []
  for (const event of events) {
    const classNames = event.lesson.classNames.filter((className) => {
      return !events.some(
        (other) =>
          other.lesson.id !== event.lesson.id &&
          other.lesson.lessonType === event.lesson.lessonType &&
          other.lesson.classNames.includes(className) &&
          (other.firstDate > event.lastDate ||
            (event.firstDate === event.lastDate &&
              other.firstDate === event.lastDate &&
              other.lastDate > event.lastDate)),
      )
    })
    if (classNames.length === 0) continue

    lessons.push(classNames.length === event.lesson.classNames.length ? event.lesson : { ...event.lesson, classNames })
  }

  return { lessons: lessons.sort(lessonOrder) }
}

export function calendarEventsUrl(occurrence: { id: number; year: number; semester: 1 | 2; faculty: string }): URL {
  const url = new URL(
    `${SIGARRA_CALENDAR_EVENTS_ENDPOINT}/${encodeURIComponent(occurrence.faculty)}/uc/${occurrence.id}/`,
  )
  url.searchParams.set('academic_year', String(occurrence.year))
  for (const period of CALENDAR_PERIODS_BY_SEMESTER[occurrence.semester]) {
    url.searchParams.append('period', String(period))
  }
  return url
}

export function createSigarraCalendarClassSync({
  username,
  password,
  fetch: fetchImpl = fetch,
}: {
  /** Sigarra service account. Both login and the calendar reads use it. */
  username: string
  password: string
  /** Injected in tests; defaults to the runtime `fetch`. */
  fetch?: typeof fetch
}): CatalogClassSource {
  const session = createSigarraSession({ username, password, fetchImpl })

  return {
    async fetchSchedule(occurrence) {
      if (!occurrence.faculty) {
        throw new Error(`Occurrence ${occurrence.id} has no Sigarra faculty derived from its URL`)
      }

      const response = await session.get(calendarEventsUrl({ ...occurrence, faculty: occurrence.faculty }))
      if (!response.ok) {
        throw new Error(
          `Sigarra calendar schedule for occurrence ${occurrence.id} (${occurrence.faculty}) returned ${response.status}`,
        )
      }

      let body: unknown
      try {
        body = await response.json()
      } catch {
        throw new Error(`Sigarra calendar schedule for occurrence ${occurrence.id} returned invalid JSON`)
      }

      return parseCalendarOccurrenceSchedule(body, occurrence.id)
    },
  }
}
