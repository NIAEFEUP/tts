#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4bda81db3d5f791662c7c1ffcd636de268e02fb5e989fea367f03cf5ad09f2f4/contract'
import startContract from '../../snapshots/4bda81db3d5f791662c7c1ffcd636de268e02fb5e989fea367f03cf5ad09f2f4/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/5593cc5e6446b3dfc5c9783d192a8d34e955fd14db8df18d6c6c5b22d1780fad/contract'
import endContract from '../../snapshots/5593cc5e6446b3dfc5c9783d192a8d34e955fd14db8df18d6c6c5b22d1780fad/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.dropIndex({
        schema: 'public',
        table: 'ExchangeCycle',
        index: 'ExchangeCycle_hash_idx_d25bc543',
      }),
      this.dropColumn({ schema: 'public', table: 'ExchangeCycle', column: 'hash' }),
      this.addColumn({
        schema: 'public',
        table: 'ExchangeParticipant',
        column: col('verificationTokenHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'ExchangeParticipant',
        constraint: 'ExchangeParticipant_verificationTokenHash_key',
        columns: ['verificationTokenHash'],
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
