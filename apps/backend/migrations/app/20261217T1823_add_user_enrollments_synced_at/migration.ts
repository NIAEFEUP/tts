#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4bda81db3d5f791662c7c1ffcd636de268e02fb5e989fea367f03cf5ad09f2f4/contract'
import endContract from '../../snapshots/4bda81db3d5f791662c7c1ffcd636de268e02fb5e989fea367f03cf5ad09f2f4/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/5cad5783e1cd3879231ce550494be859a5c52d1cd9ca3af91e1fb8d3f57af8c1/contract'
import startContract from '../../snapshots/5cad5783e1cd3879231ce550494be859a5c52d1cd9ca3af91e1fb8d3f57af8c1/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration'
import postgres from '@prisma/orm-postgres/runtime'

// Existing accounts predate the first-visit marker. Mark them initialized so a
// historic schedule that is empty by local decision (an accepted drop) is not
// mistaken for a never-synced account and restored from Sigarra. Only users
// created after this migration start with a null marker.
const { sql: db, raw, contract } = postgres<End>({ contractJson: endContract })

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'User',
        column: col('enrollmentsSyncedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.dataTransform(contract, 'backfill-User-enrollmentsSyncedAt', {
        check: () =>
          db.public.User.select('id')
            .where((user, fns) => fns.eq(user.enrollmentsSyncedAt, null))
            .limit(1),
        run: () =>
          raw.sql`
            UPDATE "public"."User"
               SET "enrollmentsSyncedAt" = now()
             WHERE "enrollmentsSyncedAt" IS NULL
          `
            .affectedCount()
            .build(),
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
