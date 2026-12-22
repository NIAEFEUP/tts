#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/1a2506ab718335fba8590012b504bc0c1fe8aabc7f952bd73e44641c14719095/contract'
import endContract from '../../snapshots/1a2506ab718335fba8590012b504bc0c1fe8aabc7f952bd73e44641c14719095/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/d054784d393aa4de7f3943703d571e15eb0c09ead16fc6d5647f0fb2daa36305/contract'
import startContract from '../../snapshots/d054784d393aa4de7f3943703d571e15eb0c09ead16fc6d5647f0fb2daa36305/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration'
import postgres from '@prisma/orm-postgres/runtime'

// The old table only held role changes, so every existing row backfills to
// kind ROLE before `kind` becomes NOT NULL.
const { sql: db, raw, contract } = postgres<End>({ contractJson: endContract })

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      ...this.renameTable({ schema: 'public', table: 'UserRoleChange', to: 'UserAdminChange' }),
      this.addColumn({
        schema: 'public',
        table: 'UserAdminChange',
        column: col('action', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'UserAdminChange',
        column: col('courseId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'UserAdminChange',
        column: col('occurrenceId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'UserAdminChange',
        column: col('occurrenceYear', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'UserAdminChange',
        column: col('kind', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.dataTransform(contract, 'backfill-UserAdminChange-kind', {
        check: () =>
          db.public.UserAdminChange.select('id')
            .where((change, fns) => fns.eq(change.kind, null))
            .limit(1),
        run: () =>
          raw.sql`
            UPDATE "public"."UserAdminChange"
               SET "kind" = 'ROLE'
             WHERE "kind" IS NULL
          `
            .affectedCount()
            .build(),
      }),
      this.setNotNull({ schema: 'public', table: 'UserAdminChange', column: 'kind' }),
      this.dropNotNull({ schema: 'public', table: 'UserAdminChange', column: 'fromRole' }),
      this.dropNotNull({ schema: 'public', table: 'UserAdminChange', column: 'toRole' }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'UserAdminChange',
        constraint: 'UserAdminChange_action_check_003446ed',
        expression: `"action" IN ('GRANT', 'REVOKE')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'UserAdminChange',
        constraint: 'UserAdminChange_kind_check_276078f5',
        expression: `"kind" IN ('ROLE', 'COURSE_SCOPE', 'OCCURRENCE_SCOPE')`,
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
