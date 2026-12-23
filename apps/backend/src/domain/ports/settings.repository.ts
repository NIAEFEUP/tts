// Read/write port for runtime settings stored in Postgres. Routes and
// use-cases depend on this interface; the Prisma implementation lives in
// `infrastructure/database/repositories/`.

import type { CourseUnitSemester } from './course-unit.repository'

/**
 * The academic term the app is serving: the first year of the academic year
 * (e.g. 2026 for 2026/27) and the semester (1 or 2). Stored manually in the
 * `Setting` table, never derived from the clock: the calendar cannot know
 * whether the new term's catalog and classes are ready yet.
 */
export type ActiveTerm = {
  year: number
  semester: CourseUnitSemester
}

/** One row of the `Setting` key/value table. */
export type Setting = {
  key: string
  /** JSON-encoded value, validated by the use-case that reads it. */
  value: string
  updatedAt: Date
  /** `User.id` of the admin who last wrote the row, or null for seeded writes. */
  updatedBy: string | null
}

export type SettingsRepository = {
  /** The setting with this key, or `null` when it has never been written. */
  find(key: string): Promise<Setting | null>
  /** Creates or replaces the setting and returns the stored row. */
  upsert(input: { key: string; value: string; updatedBy: string | null }): Promise<Setting>
}
