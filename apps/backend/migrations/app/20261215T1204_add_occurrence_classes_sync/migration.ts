#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/42323021d98e2793b2a524a5ae17f519f1d049b168a29325815964a514ca46f3/contract'
import startContract from '../../snapshots/42323021d98e2793b2a524a5ae17f519f1d049b168a29325815964a514ca46f3/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/5cad5783e1cd3879231ce550494be859a5c52d1cd9ca3af91e1fb8d3f57af8c1/contract'
import endContract from '../../snapshots/5cad5783e1cd3879231ce550494be859a5c52d1cd9ca3af91e1fb8d3f57af8c1/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Occurrence',
        column: col('classesSyncAttemptedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Occurrence',
        column: col('classesSyncLockedUntil', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Occurrence',
        column: col('classesSyncedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
