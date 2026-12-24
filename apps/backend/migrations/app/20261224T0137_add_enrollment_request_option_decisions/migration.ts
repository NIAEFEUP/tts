#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2523260f346870cba5a8bf17632f3990dab10c711558cf7dccab2dd3e0045f4d/contract'
import endContract from '../../snapshots/2523260f346870cba5a8bf17632f3990dab10c711558cf7dccab2dd3e0045f4d/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/556688339d0c1cfbb0094074d9f975787104790429dd471c4e9daa18caf35c88/contract'
import startContract from '../../snapshots/556688339d0c1cfbb0094074d9f975787104790429dd471c4e9daa18caf35c88/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col, lit, rawSql } from '@prisma/orm-postgres/migration'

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
      this.dropCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequest',
        constraint: 'EnrollmentRequest_status_check_a8137f16',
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
      // The legacy request carried the admin decision at request level: its
      // options had no state. Backfill each option from the parent request so
      // historical decisions are preserved before the constraints are added:
      // withdrawn options are CANCELLED, accepted ones TREATED, rejected ones
      // REJECTED. Legacy rejections kept `status = PENDING`; normalizing them to
      // `status = REJECTED`/`adminState = TREATED` matches the new aggregate
      // state and keeps them from being cancelled or reopened.
      rawSql({
        id: 'data_migration.backfill-enrollment-option-cancelled',
        label: 'Data transform: backfill-enrollment-option-cancelled',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'Check backfill-enrollment-option-cancelled has work to do',
            sql: 'SELECT EXISTS (SELECT 1 FROM "public"."EnrollmentRequestOption" AS o INNER JOIN "public"."EnrollmentRequest" AS r ON r."id" = o."requestId" WHERE r."status" = \'CANCELLED\' AND o."adminState" <> \'CANCELLED\' LIMIT 1) AS ok',
            params: [],
          },
        ],
        execute: [
          {
            description: 'Run backfill-enrollment-option-cancelled',
            sql: 'UPDATE "public"."EnrollmentRequestOption" AS o SET "adminState" = \'CANCELLED\' FROM "public"."EnrollmentRequest" AS r WHERE r."id" = o."requestId" AND r."status" = \'CANCELLED\' AND o."adminState" <> \'CANCELLED\'',
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'Verify backfill-enrollment-option-cancelled resolved all violations',
            sql: 'SELECT NOT EXISTS (SELECT 1 FROM "public"."EnrollmentRequestOption" AS o INNER JOIN "public"."EnrollmentRequest" AS r ON r."id" = o."requestId" WHERE r."status" = \'CANCELLED\' AND o."adminState" <> \'CANCELLED\' LIMIT 1) AS ok',
            params: [],
          },
        ],
      }),
      rawSql({
        id: 'data_migration.backfill-enrollment-option-treated',
        label: 'Data transform: backfill-enrollment-option-treated',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'Check backfill-enrollment-option-treated has work to do',
            sql: 'SELECT EXISTS (SELECT 1 FROM "public"."EnrollmentRequestOption" AS o INNER JOIN "public"."EnrollmentRequest" AS r ON r."id" = o."requestId" WHERE r."status" = \'ACCEPTED\' AND o."adminState" <> \'TREATED\' LIMIT 1) AS ok',
            params: [],
          },
        ],
        execute: [
          {
            description: 'Run backfill-enrollment-option-treated',
            sql: 'UPDATE "public"."EnrollmentRequestOption" AS o SET "adminState" = \'TREATED\' FROM "public"."EnrollmentRequest" AS r WHERE r."id" = o."requestId" AND r."status" = \'ACCEPTED\' AND o."adminState" <> \'TREATED\'',
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'Verify backfill-enrollment-option-treated resolved all violations',
            sql: 'SELECT NOT EXISTS (SELECT 1 FROM "public"."EnrollmentRequestOption" AS o INNER JOIN "public"."EnrollmentRequest" AS r ON r."id" = o."requestId" WHERE r."status" = \'ACCEPTED\' AND o."adminState" <> \'TREATED\' LIMIT 1) AS ok',
            params: [],
          },
        ],
      }),
      rawSql({
        id: 'data_migration.backfill-enrollment-option-rejected',
        label: 'Data transform: backfill-enrollment-option-rejected',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'Check backfill-enrollment-option-rejected has work to do',
            sql: 'SELECT EXISTS (SELECT 1 FROM "public"."EnrollmentRequestOption" AS o INNER JOIN "public"."EnrollmentRequest" AS r ON r."id" = o."requestId" WHERE r."status" = \'PENDING\' AND r."adminState" = \'REJECTED\' AND o."adminState" <> \'REJECTED\' LIMIT 1) AS ok',
            params: [],
          },
        ],
        execute: [
          {
            description: 'Run backfill-enrollment-option-rejected',
            sql: 'UPDATE "public"."EnrollmentRequestOption" AS o SET "adminState" = \'REJECTED\' FROM "public"."EnrollmentRequest" AS r WHERE r."id" = o."requestId" AND r."status" = \'PENDING\' AND r."adminState" = \'REJECTED\' AND o."adminState" <> \'REJECTED\'',
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'Verify backfill-enrollment-option-rejected resolved all violations',
            sql: 'SELECT NOT EXISTS (SELECT 1 FROM "public"."EnrollmentRequestOption" AS o INNER JOIN "public"."EnrollmentRequest" AS r ON r."id" = o."requestId" WHERE r."status" = \'PENDING\' AND r."adminState" = \'REJECTED\' AND o."adminState" <> \'REJECTED\' LIMIT 1) AS ok',
            params: [],
          },
        ],
      }),
      rawSql({
        id: 'data_migration.normalize-legacy-rejected-enrollment-request',
        label: 'Data transform: normalize-legacy-rejected-enrollment-request',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [
          {
            description: 'Check normalize-legacy-rejected-enrollment-request has work to do',
            sql: 'SELECT EXISTS (SELECT 1 FROM "public"."EnrollmentRequest" AS r WHERE r."status" = \'PENDING\' AND r."adminState" = \'REJECTED\' LIMIT 1) AS ok',
            params: [],
          },
        ],
        execute: [
          {
            description: 'Run normalize-legacy-rejected-enrollment-request',
            sql: 'UPDATE "public"."EnrollmentRequest" AS r SET "status" = \'REJECTED\', "adminState" = \'TREATED\' WHERE r."status" = \'PENDING\' AND r."adminState" = \'REJECTED\'',
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'Verify normalize-legacy-rejected-enrollment-request resolved all violations',
            sql: 'SELECT NOT EXISTS (SELECT 1 FROM "public"."EnrollmentRequest" AS r WHERE r."status" = \'PENDING\' AND r."adminState" = \'REJECTED\' LIMIT 1) AS ok',
            params: [],
          },
        ],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequest',
        constraint: 'EnrollmentRequest_adminState_check_f04e0819',
        expression: `"adminState" IN ('UNTREATED', 'TREATED', 'REJECTED', 'AWAITING_INFORMATION', 'PARTIALLY_TREATED')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequest',
        constraint: 'EnrollmentRequest_status_check_ae299893',
        expression: `"status" IN ('PENDING', 'ACCEPTED', 'REJECTED', 'PARTIALLY_ACCEPTED', 'CANCELLED')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequestOption',
        constraint: 'EnrollmentRequestOption_adminState_check_f6b127f9',
        expression: `"adminState" IN ('UNTREATED', 'TREATED', 'REJECTED', 'CANCELLED')`,
      }),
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
