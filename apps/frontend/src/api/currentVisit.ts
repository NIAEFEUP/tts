import type { ActiveTerm } from '../@types'

export const CURRENT_VISIT_KEY = 'niaefeup-tts.current-visit'

export type StoredVisit = {
  year?: unknown
  semester?: unknown
}

const formatSchoolYear = (year: number) => `${year}/${String(year + 1).slice(-2)}`

const storedVisitYear = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value !== 'string') return null
  const match = value.match(/^(\d{4})(?:\/\d{2})?$/)
  return match ? Number(match[1]) : null
}

/** Parses the stored current-visit marker, tolerating legacy or corrupt values. */
export const parseStoredVisit = (raw: string | null): StoredVisit | null => {
  if (raw === null) return null
  try {
    const value = JSON.parse(raw)
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

/** Whether a stored visit marker belongs to the same term, including legacy formats. */
export const isVisitForTerm = (visit: StoredVisit | null, term: ActiveTerm): boolean => {
  if (!visit) return false
  return storedVisitYear(visit.year) === term.year && Number(String(visit.semester)) === term.semester
}

export const createVisitMarker = (term: ActiveTerm) => ({
  year: formatSchoolYear(term.year),
  semester: String(term.semester),
})

export const visitMarkerTerm = (visit: StoredVisit | null): ActiveTerm | null => {
  const year = storedVisitYear(visit?.year)
  const semester = Number(String(visit?.semester))

  if (year === null || (semester !== 1 && semester !== 2)) return null
  return { year, semester }
}

export const clearStoragePreservingKeys = (
  storage: Pick<Storage, 'clear' | 'getItem' | 'setItem'>,
  keys: string[],
): void => {
  const preservedValues = keys.map((key) => [key, storage.getItem(key)] as const)
  storage.clear()
  preservedValues.forEach(([key, value]) => {
    if (value !== null) storage.setItem(key, value)
  })
}
