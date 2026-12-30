#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/a37f1ff137c916b81fd85f6b98ab1693f3a968d9ff89f3614ca294f3e043f197/contract'
import endContract from '../../snapshots/a37f1ff137c916b81fd85f6b98ab1693f3a968d9ff89f3614ca294f3e043f197/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/ec9a5c8b16809f3258a05b799c252b1947d0e4b1d6f03cdfa2a3ccb5e9741713/contract'
import startContract from '../../snapshots/ec9a5c8b16809f3258a05b799c252b1947d0e4b1d6f03cdfa2a3ccb5e9741713/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'EnrollmentRequestOption',
        column: col('decidedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      // The decision time of existing options was not stored. The last update of
      // their request is the closest value that is never too early.
      rawSql({
        id: 'data_migration.backfill-enrollment-option-decided-at',
        label: 'Data transform: backfill-enrollment-option-decided-at',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'Check backfill-enrollment-option-decided-at has work to do',
            sql: 'SELECT EXISTS (SELECT 1 FROM "public"."EnrollmentRequestOption" AS o WHERE o."adminState" IN (\'TREATED\', \'REJECTED\') AND o."decidedAt" IS NULL LIMIT 1) AS ok',
            params: [],
          },
        ],
        execute: [
          {
            description: 'Run backfill-enrollment-option-decided-at',
            sql: 'UPDATE "public"."EnrollmentRequestOption" AS o SET "decidedAt" = r."updatedAt" FROM "public"."EnrollmentRequest" AS r WHERE r."id" = o."requestId" AND o."adminState" IN (\'TREATED\', \'REJECTED\') AND o."decidedAt" IS NULL',
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'Verify backfill-enrollment-option-decided-at resolved all violations',
            sql: 'SELECT NOT EXISTS (SELECT 1 FROM "public"."EnrollmentRequestOption" AS o WHERE o."adminState" IN (\'TREATED\', \'REJECTED\') AND o."decidedAt" IS NULL LIMIT 1) AS ok',
            params: [],
          },
        ],
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
