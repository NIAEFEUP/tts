// Copy the real curricular years from the committed catalog fixture onto an
// existing database. `CourseUnit.courseUnitYear` has no source in Postgres
// (legacy's `course_metadata` table was dropped), so the migration backfills
// every existing row with a placeholder: year 1, or 0 when the database was
// brought forward with `db:update`, which skips the migration's data transform.
//
// This is the non-destructive repair path: it updates only that one column and
// touches no dependent row — users, planner state, exchanges, enrollments and
// classes are left alone. It runs against any DATABASE_URL, unlike `db:seed` /
// `db:seed:demo`, which truncate every table and refuse non-loopback hosts.
//
// Matching order: the fixture's sigarraUcId first, then surviving occurrence
// identity for legacy rows without a Sigarra id, then a one-to-one
// (courseId, acronym) fallback. A fixture unit with no row only warns (run
// `catalog:ingest` to add missing units); a unit that cannot be resolved
// unambiguously is reported and its candidate rows are left untouched, while
// unrelated unambiguous repairs still apply.
//
// Run: bun run catalog:sync-years

import { db } from '@/infrastructure/database/prisma'
import fixture from './fixtures/feup-leic-meic-mesw.json' with { type: 'json' }
import { planYearRepair } from './sync-course-unit-years-core'

async function main(): Promise<void> {
  try {
    const rows = await db.orm.public.CourseUnit.select(
      'id',
      'courseId',
      'acronym',
      'courseUnitYear',
      'sigarraUcId',
    ).all()
    const occurrences = await db.orm.public.Occurrence.select('id', 'year', 'courseUnitId').all()

    const plan = planYearRepair({
      units: fixture.courseUnits,
      occurrences: fixture.occurrences,
      rows,
      dbOccurrences: occurrences,
    })

    if (plan.unmatched.length > 0) {
      console.warn(
        `No CourseUnit for ${plan.unmatched.length} fixture unit(s) — run \`bun run catalog:ingest\` to add them:\n` +
          `  ${plan.unmatched.join('\n  ')}`,
      )
    }

    if (plan.updates.length > 0) {
      await db.transaction(async (tx) => {
        for (const update of plan.updates) {
          await tx.orm.public.CourseUnit.where({ id: update.id }).update({ courseUnitYear: update.year })
        }
      })
    }

    console.log(
      `Catalog years synced: ${plan.updates.length} updated, ${plan.alreadyCorrect} already correct, ` +
        `${plan.unmatched.length} unmatched, ${plan.conflicts.length} conflicted.`,
    )

    if (plan.conflicts.length > 0) {
      throw new Error(
        `Cannot sync catalog years — ${plan.conflicts.length} conflicting match(es) left untouched:\n` +
          `  ${plan.conflicts.join('\n  ')}`,
      )
    }
  } finally {
    await db.close()
  }
}

await main()
