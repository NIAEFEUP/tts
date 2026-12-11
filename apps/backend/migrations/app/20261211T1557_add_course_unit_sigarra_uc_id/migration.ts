#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1491bff006ca2a2fb5e19ab4e1833faba2aca6ed6281d416a65874a20a2e9cf9/contract'
import endContract from '../../snapshots/1491bff006ca2a2fb5e19ab4e1833faba2aca6ed6281d416a65874a20a2e9cf9/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/71b00e7b7906404008b30d1d10ef74875ae74f6d6d1e22eaf66878053fc96c5f/contract'
import startContract from '../../snapshots/71b00e7b7906404008b30d1d10ef74875ae74f6d6d1e22eaf66878053fc96c5f/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CourseUnit',
        column: col('sigarraUcId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'CourseUnit',
        index: 'CourseUnit_sigarraUcId_idx_12931da4',
        columns: ['sigarraUcId'],
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
