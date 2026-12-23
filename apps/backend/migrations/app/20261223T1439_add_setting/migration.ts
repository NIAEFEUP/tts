#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/556688339d0c1cfbb0094074d9f975787104790429dd471c4e9daa18caf35c88/contract'
import endContract from '../../snapshots/556688339d0c1cfbb0094074d9f975787104790429dd471c4e9daa18caf35c88/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/c3517b4785d256abfc09442af1b5c07b6b505dedcbaeaa93a3c7d56771dc0a78/contract'
import startContract from '../../snapshots/c3517b4785d256abfc09442af1b5c07b6b505dedcbaeaa93a3c7d56771dc0a78/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration'
import postgres from '@prisma/orm-postgres/runtime'

// Seed the active term served when this migration ships (2026/27, 1st
// semester). From here on the row is the single source of truth: an admin
// changes it through the API when the next term's catalog is ready, with no
// deploy. `ON CONFLICT DO NOTHING` keeps a re-run from overwriting a term that
// was already switched after the migration applied.
const { raw, contract } = postgres<End>({ contractJson: endContract })

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'Setting',
        columns: [
          col('key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('updatedBy', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('value', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['key'])],
      }),
      this.dataTransform(contract, 'seed-Setting-activeTerm', {
        check: () =>
          raw.sql`
            SELECT 1 AS missing
             WHERE NOT EXISTS (
               SELECT 1 FROM "public"."Setting" WHERE "key" = 'activeTerm'
             )
          `.returnsRow({ missing: 'pg/int4@1' }),
        run: () =>
          raw.sql`
            INSERT INTO "public"."Setting" ("key", "value", "updatedAt", "updatedBy")
            VALUES ('activeTerm', '{"year":2026,"semester":1}', now(), NULL)
            ON CONFLICT ("key") DO NOTHING
          `
            .affectedCount()
            .build(),
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
