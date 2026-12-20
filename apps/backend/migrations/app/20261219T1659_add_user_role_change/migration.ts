#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/5593cc5e6446b3dfc5c9783d192a8d34e955fd14db8df18d6c6c5b22d1780fad/contract'
import startContract from '../../snapshots/5593cc5e6446b3dfc5c9783d192a8d34e955fd14db8df18d6c6c5b22d1780fad/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/d054784d393aa4de7f3943703d571e15eb0c09ead16fc6d5647f0fb2daa36305/contract'
import endContract from '../../snapshots/d054784d393aa4de7f3943703d571e15eb0c09ead16fc6d5647f0fb2daa36305/contract.json' with { type: 'json' }
import { Migration, MigrationCLI, checkExpression, col, fn, primaryKey } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'UserRoleChange',
        columns: [
          col('changedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('fromRole', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('toRole', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('UserRoleChange_fromRole_check_8a968ca6', `"fromRole" IN ('USER', 'ADMIN', 'SUPERUSER')`),
          checkExpression('UserRoleChange_toRole_check_22602f05', `"toRole" IN ('USER', 'ADMIN', 'SUPERUSER')`),
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserRoleChange',
        index: 'UserRoleChange_changedById_createdAt_idx_21dfd83a',
        columns: ['changedById', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserRoleChange',
        index: 'UserRoleChange_changedById_idx_d6e6aadb',
        columns: ['changedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserRoleChange',
        index: 'UserRoleChange_userId_createdAt_idx_f726f04a',
        columns: ['userId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserRoleChange',
        index: 'UserRoleChange_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserRoleChange',
        foreignKey: {
          name: 'UserRoleChange_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserRoleChange',
        foreignKey: {
          name: 'UserRoleChange_changedById_fkey',
          columns: ['changedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
