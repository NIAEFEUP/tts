#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4c7adb5882809aab4311e2277303b7908ba110eccd4fc7e1e3b71a5d9bc5244f/contract'
import startContract from '../../snapshots/4c7adb5882809aab4311e2277303b7908ba110eccd4fc7e1e3b71a5d9bc5244f/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/e634bf73737654edc254f1404ff3513e92b5553f1bf48166e18e7b6e98c69d50/contract'
import endContract from '../../snapshots/e634bf73737654edc254f1404ff3513e92b5553f1bf48166e18e7b6e98c69d50/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequest',
        constraint: 'EnrollmentRequest_adminState_check_49a4ff70',
      }),
      this.addColumn({
        schema: 'public',
        table: 'EnrollmentRequestOption',
        column: col('adminState', 'text', {
          notNull: true,
          default: lit('UNTREATED'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequest',
        constraint: 'EnrollmentRequest_adminState_check_f04e0819',
        expression: `"adminState" IN ('UNTREATED', 'TREATED', 'REJECTED', 'AWAITING_INFORMATION', 'PARTIALLY_TREATED')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequestOption',
        constraint: 'EnrollmentRequestOption_adminState_check_3bf5f604',
        expression: `"adminState" IN ('UNTREATED', 'TREATED', 'REJECTED')`,
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
