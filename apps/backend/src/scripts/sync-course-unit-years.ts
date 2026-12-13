// Copy the real curricular years from the committed catalog fixture onto an
// existing database. `CourseUnit.courseUnitYear` has no source in Postgres
// (legacy's `course_metadata` table was dropped), so the migration backfills
// every existing row with a placeholder: year 1, or 0 when the database was
// brought forward with `db:update`, which skips the migration's data transform.
//
// This is the non-destructive repair path: it updates only that one column,
// matches each unit by (courseId, acronym, semester), and touches no dependent
// row — users, planner state, exchanges, enrollments and classes are left
// alone. It runs against any DATABASE_URL, unlike `db:seed` / `db:seed:demo`,
// which truncate every table and refuse non-loopback hosts.
//
// A fixture unit without a clean database match splits two ways, by risk:
// no row at all is harmless — there is nothing to update, so it only warns
// (run `catalog:ingest` to add the missing units) — while several candidate
// rows are dangerous, because guessing which one to update could corrupt the
// wrong row, and that case still aborts before anything is written.
//
// Run: bun run catalog:sync-years

import { db } from '@/infrastructure/database/prisma'
import fixture from './fixtures/feup-leic-meic-mesw.json' with { type: 'json' }

/** A course unit's natural key — what `CourseUnit` rows are seeded from. */
function unitKey(unit: { courseId: number; acronym: string; semester: number }): string {
  return `${unit.courseId}:${unit.acronym}:${unit.semester}`
}

async function main(): Promise<void> {
  try {
    const rows = await db.orm.public.CourseUnit.select('id', 'courseId', 'acronym', 'semester', 'courseUnitYear').all()

    const rowsByKey = new Map<string, typeof rows>()
    for (const row of rows) {
      const key = unitKey(row)
      const matching = rowsByKey.get(key)
      if (matching) matching.push(row)
      else rowsByKey.set(key, [row])
    }

    const updates: Array<{ id: number; year: number }> = []
    const unmatched: string[] = []
    const ambiguous: string[] = []

    for (const unit of fixture.courseUnits) {
      const key = unitKey(unit)
      const matching = rowsByKey.get(key)

      if (!matching) {
        unmatched.push(`${unit.acronym} (course ${unit.courseId}, semester ${unit.semester})`)
        continue
      }

      if (matching.length > 1) {
        ambiguous.push(`${key} → ids ${matching.map((row) => row.id).join(', ')}`)
        continue
      }

      const row = matching[0]
      if (row.courseUnitYear !== unit.courseUnitYear) {
        updates.push({ id: row.id, year: unit.courseUnitYear })
      }
    }

    // A fixture unit with no database row updates nothing, so nothing is at
    // risk: warn and keep going (`catalog:ingest` adds the missing units).
    // A fixture unit with SEVERAL candidate rows is the dangerous case —
    // guessing which one to update is worse than leaving them all untouched —
    // so it still aborts before anything is written.
    if (unmatched.length > 0) {
      console.warn(
        `No CourseUnit for ${unmatched.length} fixture unit(s) — run \`bun run catalog:ingest\` to add them:\n` +
          `  ${unmatched.join('\n  ')}`,
      )
    }

    if (ambiguous.length > 0) {
      throw new Error(`Cannot sync catalog years — ambiguous natural key for:\n  ${ambiguous.join('\n  ')}`)
    }

    if (updates.length > 0) {
      await db.transaction(async (tx) => {
        for (const update of updates) {
          await tx.orm.public.CourseUnit.where({ id: update.id }).update({ courseUnitYear: update.year })
        }
      })
    }

    const matched = fixture.courseUnits.length - unmatched.length
    console.log(
      `Catalog years synced: ${updates.length} updated, ${matched - updates.length} already correct, ` +
        `${unmatched.length} unmatched.`,
    )
  } finally {
    await db.close()
  }
}

await main()
