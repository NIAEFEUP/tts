import type { CourseUnitSemester } from '@/domain/ports/course-unit.repository'
import type { SettingsRepository } from '@/domain/ports/settings.repository'
import {
  ACTIVE_TERM_SETTING_KEY,
  MAX_ACTIVE_TERM_YEAR,
  MIN_ACTIVE_TERM_YEAR,
  isValidActiveTermYear,
  parseActiveTerm,
  serialiseActiveTerm,
  type ActiveTerm,
} from '@/domain/value-objects/active-term'

export type ActiveTermDeps = {
  settings: SettingsRepository
}

/** Reads the single source of truth for the term the app is serving. */
export function createGetActiveTerm({ settings }: ActiveTermDeps) {
  return async function getActiveTerm(): Promise<ActiveTerm> {
    const setting = await settings.find(ACTIVE_TERM_SETTING_KEY)
    if (!setting) throw new Error(`Setting "${ACTIVE_TERM_SETTING_KEY}" is not configured`)
    return parseActiveTerm(setting.value)
  }
}

export type SetActiveTermInput = {
  year: number
  semester: CourseUnitSemester
  /** `User.id` of the admin making the change; recorded on the row. */
  updatedBy: string
}

/** Validates and persists a new active term. Year and semester change together. */
export function createSetActiveTerm({ settings }: ActiveTermDeps) {
  return async function setActiveTerm(input: SetActiveTermInput): Promise<ActiveTerm> {
    if (!isValidActiveTermYear(input.year)) {
      throw new Error(`Active term year must be an integer between ${MIN_ACTIVE_TERM_YEAR} and ${MAX_ACTIVE_TERM_YEAR}`)
    }
    if (input.semester !== 1 && input.semester !== 2) {
      throw new Error('Active term semester must be 1 or 2')
    }

    const term: ActiveTerm = { year: input.year, semester: input.semester }
    await settings.upsert({
      key: ACTIVE_TERM_SETTING_KEY,
      value: serialiseActiveTerm(term),
      updatedBy: input.updatedBy,
    })
    return term
  }
}
