#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1491bff006ca2a2fb5e19ab4e1833faba2aca6ed6281d416a65874a20a2e9cf9/contract'
import startContract from '../../snapshots/1491bff006ca2a2fb5e19ab4e1833faba2aca6ed6281d416a65874a20a2e9cf9/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/9f8ae33ad21fabf120e8242e35b92adf2067140b696de170ef48d2f94bd7b264/contract'
import endContract from '../../snapshots/9f8ae33ad21fabf120e8242e35b92adf2067140b696de170ef48d2f94bd7b264/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration'
import postgres from '@prisma/orm-postgres/runtime'

// Semester moves from the abstract CourseUnit to the concrete Occurrence:
// Sigarra legitimately creates one occurrence per semester for a unit taught
// in both (the first full crawl found 268 such units in 2026), so a unit/year
// can have two Occurrence rows. The unique (courseUnitId, year, courseId) is
// therefore dropped; the composite (id, year) PK still identifies a row.
//
// Existing occurrence rows inherit their unit's semester. The column must be
// added nullable, backfilled while CourseUnit.semester still exists, and only
// then set NOT NULL and have the old column dropped. A dataTransform `run`
// closure must return one query plan synchronously, so a per-row ORM
// select-then-update loop is not possible; the joined UPDATE is the one-shot
// equivalent. `db.raw.sql` targets the end contract (as the dataTransform
// requires) while the raw UPDATE may still read CourseUnit.semester at
// execution time.
const { sql: db, raw, contract } = postgres<End>({ contractJson: endContract })

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Occurrence',
        column: col('semester', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.dataTransform(contract, 'backfill-Occurrence-semester', {
        check: () =>
          db.public.Occurrence.select('id')
            .where((occurrence, fns) => fns.eq(occurrence.semester, null))
            .limit(1),
        run: () =>
          // A legacy unit semester outside 1..2 (the v4 importer could store
          // arbitrary ints) is left NULL on purpose: `setNotNull` below then
          // aborts the migration with the affected rows still queryable,
          // instead of copying an invalid value that the API would reject
          // with a 500 later. Fix those CourseUnit rows and re-run.
          raw.sql`
            UPDATE "public"."Occurrence" AS o
               SET "semester" = u."semester"
              FROM "public"."CourseUnit" AS u
             WHERE o."courseUnitId" = u."id"
               AND o."semester" IS NULL
               AND u."semester" IN (1, 2)
          `
            .affectedCount()
            .build(),
      }),
      this.setNotNull({ schema: 'public', table: 'Occurrence', column: 'semester' }),
      this.dropConstraint({
        schema: 'public',
        table: 'Occurrence',
        constraint: 'Occurrence_courseUnitId_year_courseId_key',
      }),
      this.dropColumn({ schema: 'public', table: 'CourseUnit', column: 'semester' }),
      this.createIndex({
        schema: 'public',
        table: 'Occurrence',
        index: 'Occurrence_courseUnitId_year_idx_bea21125',
        columns: ['courseUnitId', 'year'],
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
