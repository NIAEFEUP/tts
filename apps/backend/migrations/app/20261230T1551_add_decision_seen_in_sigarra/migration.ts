#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2523260f346870cba5a8bf17632f3990dab10c711558cf7dccab2dd3e0045f4d/contract'
import startContract from '../../snapshots/2523260f346870cba5a8bf17632f3990dab10c711558cf7dccab2dd3e0045f4d/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/ec9a5c8b16809f3258a05b799c252b1947d0e4b1d6f03cdfa2a3ccb5e9741713/contract'
import endContract from '../../snapshots/ec9a5c8b16809f3258a05b799c252b1947d0e4b1d6f03cdfa2a3ccb5e9741713/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'EnrollmentRequestOption',
        column: col('seenInSigarraAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ExchangeItem',
        column: col('seenInSigarraAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
