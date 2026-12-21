#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/42323021d98e2793b2a524a5ae17f519f1d049b168a29325815964a514ca46f3/contract'
import endContract from '../../snapshots/42323021d98e2793b2a524a5ae17f519f1d049b168a29325815964a514ca46f3/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/9f8ae33ad21fabf120e8242e35b92adf2067140b696de170ef48d2f94bd7b264/contract'
import startContract from '../../snapshots/9f8ae33ad21fabf120e8242e35b92adf2067140b696de170ef48d2f94bd7b264/contract.json' with { type: 'json' }
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addUnique({
        schema: 'public',
        table: 'Occurrence',
        constraint: 'Occurrence_courseUnitId_year_courseId_semester_key',
        columns: ['courseUnitId', 'year', 'courseId', 'semester'],
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
