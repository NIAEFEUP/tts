import { afterAll, beforeAll, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import { db } from '@/infrastructure/database/prisma'
import { createOccurrenceRepository } from '@/infrastructure/database/repositories/prisma-occurrence.repository'

import { describeDb, listOccurrenceDetails } from './support/db-test-utils'

// Exercises `countForTerm` for the admin catalog coverage view against real
// PostgreSQL. Needs a seeded database; run with `bun run test:db`.
const TEST_YEAR = 1901
const SYNCED_ID = 900002301
const UNSYNCED_ID = 900002302

describeDb('occurrence countForTerm against the database', () => {
  const occurrences = createOccurrenceRepository({ db })
  let courseUnitId = 0
  let courseId = 0

  async function cleanup() {
    await db.orm.public.Occurrence.where({ year: TEST_YEAR }).delete()
  }

  beforeAll(async () => {
    const [base] = await listOccurrenceDetails()
    if (!base) throw new Error('Run `bun run db:seed:demo` before the database tests')
    courseUnitId = base.courseUnitId
    courseId = base.courseId
    await cleanup()
  })

  afterAll(async () => {
    await cleanup()
  })

  it('counts distinct courses and occurrences per term', async () => {
    await db.orm.public.Occurrence.createAll([
      {
        id: SYNCED_ID,
        year: TEST_YEAR,
        courseUnitId,
        courseId,
        semester: 1,
        ects: 6,
        url: `https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=${SYNCED_ID}`,
        classesSyncedAt: Temporal.Now.instant(),
      },
      {
        id: UNSYNCED_ID,
        year: TEST_YEAR,
        courseUnitId,
        courseId,
        semester: 2,
        ects: 6,
        url: `https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=${UNSYNCED_ID}`,
        classesSyncedAt: null,
      },
    ])

    expect(await occurrences.countForTerm(TEST_YEAR, 1)).toEqual({ courses: 1, occurrences: 1 })
    expect(await occurrences.countForTerm(TEST_YEAR, 2)).toEqual({ courses: 1, occurrences: 1 })
    expect(await occurrences.countForTerm(1899, 1)).toEqual({ courses: 0, occurrences: 0 })
  })
})
