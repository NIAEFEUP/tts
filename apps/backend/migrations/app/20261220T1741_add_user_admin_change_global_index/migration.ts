#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/57b648eb324c591f2ed5686a8b989291246d2d65095491b2f0aada86a466c8e7/contract'
import startContract from '../../snapshots/57b648eb324c591f2ed5686a8b989291246d2d65095491b2f0aada86a466c8e7/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/c3517b4785d256abfc09442af1b5c07b6b505dedcbaeaa93a3c7d56771dc0a78/contract'
import endContract from '../../snapshots/c3517b4785d256abfc09442af1b5c07b6b505dedcbaeaa93a3c7d56771dc0a78/contract.json' with { type: 'json' }
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'UserAdminChange',
        index: 'UserAdminChange_createdAt_id_idx_3855cff1',
        columns: ['createdAt', 'id'],
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
