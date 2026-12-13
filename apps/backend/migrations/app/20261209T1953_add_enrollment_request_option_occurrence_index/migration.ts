#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4c7adb5882809aab4311e2277303b7908ba110eccd4fc7e1e3b71a5d9bc5244f/contract'
import endContract from '../../snapshots/4c7adb5882809aab4311e2277303b7908ba110eccd4fc7e1e3b71a5d9bc5244f/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/71b00e7b7906404008b30d1d10ef74875ae74f6d6d1e22eaf66878053fc96c5f/contract'
import startContract from '../../snapshots/71b00e7b7906404008b30d1d10ef74875ae74f6d6d1e22eaf66878053fc96c5f/contract.json' with { type: 'json' }
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'EnrollmentRequestOption',
        index: 'EnrollmentRequestOption_occurrenceId_idx_9f58affe',
        columns: ['occurrenceId'],
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
