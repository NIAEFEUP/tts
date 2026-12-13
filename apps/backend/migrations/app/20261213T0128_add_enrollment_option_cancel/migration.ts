#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/e634bf73737654edc254f1404ff3513e92b5553f1bf48166e18e7b6e98c69d50/contract'
import startContract from '../../snapshots/e634bf73737654edc254f1404ff3513e92b5553f1bf48166e18e7b6e98c69d50/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/f9a5d0044be177348078e25b81af789fcbeef096a68efb535b9b95ca21e6057f/contract'
import endContract from '../../snapshots/f9a5d0044be177348078e25b81af789fcbeef096a68efb535b9b95ca21e6057f/contract.json' with { type: 'json' }
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequest',
        constraint: 'EnrollmentRequest_status_check_a8137f16',
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'EnrollmentRequestOption',
        constraint: 'EnrollmentRequestOption_adminState_check_3bf5f604',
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
    ]
  }
}

MigrationCLI.run(import.meta.url, M)
