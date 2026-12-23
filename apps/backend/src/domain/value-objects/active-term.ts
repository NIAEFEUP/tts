import type { ActiveTerm } from '@/domain/ports/settings.repository'

export type { ActiveTerm }

export const ACTIVE_TERM_SETTING_KEY = 'activeTerm'
export const MIN_ACTIVE_TERM_YEAR = 2000
export const MAX_ACTIVE_TERM_YEAR = 2100

export function isValidActiveTermYear(year: number): boolean {
  return Number.isInteger(year) && year >= MIN_ACTIVE_TERM_YEAR && year <= MAX_ACTIVE_TERM_YEAR
}

export function parseActiveTerm(raw: string): ActiveTerm {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error(`Setting "${ACTIVE_TERM_SETTING_KEY}" is not valid JSON`)
  }

  if (typeof value !== 'object' || value === null) {
    throw new Error(`Setting "${ACTIVE_TERM_SETTING_KEY}" is not a valid active term`)
  }

  const term = value as { year?: unknown; semester?: unknown }
  if (
    typeof term.year !== 'number' ||
    !isValidActiveTermYear(term.year) ||
    (term.semester !== 1 && term.semester !== 2)
  ) {
    throw new Error(`Setting "${ACTIVE_TERM_SETTING_KEY}" is not a valid active term`)
  }
  return { year: term.year, semester: term.semester }
}

export function serialiseActiveTerm(term: ActiveTerm): string {
  return JSON.stringify({ year: term.year, semester: term.semester })
}
