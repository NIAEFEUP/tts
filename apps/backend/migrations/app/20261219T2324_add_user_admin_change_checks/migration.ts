#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/1a2506ab718335fba8590012b504bc0c1fe8aabc7f952bd73e44641c14719095/contract'
import startContract from '../../snapshots/1a2506ab718335fba8590012b504bc0c1fe8aabc7f952bd73e44641c14719095/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/57b648eb324c591f2ed5686a8b989291246d2d65095491b2f0aada86a466c8e7/contract'
import endContract from '../../snapshots/57b648eb324c591f2ed5686a8b989291246d2d65095491b2f0aada86a466c8e7/contract.json' with { type: 'json' }
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addCheckConstraint({
        schema: 'public',
        table: 'UserAdminChange',
        constraint: 'UserAdminChange_course_payload_check_50424926',
        expression: `kind <> 'COURSE_SCOPE' OR (action IS NOT NULL AND "courseId" IS NOT NULL AND "fromRole" IS NULL AND "toRole" IS NULL AND "occurrenceId" IS NULL AND "occurrenceYear" IS NULL)`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'UserAdminChange',
        constraint: 'UserAdminChange_occurrence_payload_check_d9f199f4',
        expression: `kind <> 'OCCURRENCE_SCOPE' OR (action IS NOT NULL AND "occurrenceId" IS NOT NULL AND "occurrenceYear" IS NOT NULL AND "fromRole" IS NULL AND "toRole" IS NULL AND "courseId" IS NULL)`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'UserAdminChange',
        constraint: 'UserAdminChange_role_payload_check_de5629f2',
        expression: `kind <> 'ROLE' OR (action IS NULL AND "fromRole" IS NOT NULL AND "toRole" IS NOT NULL AND "courseId" IS NULL AND "occurrenceId" IS NULL AND "occurrenceYear" IS NULL)`,
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
