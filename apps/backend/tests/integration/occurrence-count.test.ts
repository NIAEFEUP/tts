import { afterAll, beforeAll, expect, it } from 'bun:test'
import { and } from '@prisma/orm-postgres/orm-client'
import { Temporal } from 'temporal-polyfill'

import { db } from '@/infrastructure/database/prisma'
import { createOccurrenceRepository } from '@/infrastructure/database/repositories/prisma-occurrence.repository'

import { describeDb, listOccurrenceDetails } from './support/db-test-utils'

// Exercises `countForTerm` for the admin catalog coverage view against real
// PostgreSQL. Needs a seeded database; run with `bun run test:db`.
const TEST_YEAR = 1901
const SAME_COURSE_FIRST_ID = 900002301
const SAME_COURSE_SECOND_ID = 900002302
const OTHER_COURSE_ID = 900002303
const TEST_IDS = [SAME_COURSE_FIRST_ID, SAME_COURSE_SECOND_ID, OTHER_COURSE_ID]

describeDb('occurrence countForTerm against the database', () => {
  const occurrences = createOccurrenceRepository({ db })
  let fixtures: Array<{ courseId: number; courseUnitId: number }> = []

  async function cleanup() {
    await db.orm.public.Occurrence.where((occurrence) =>
      and(occurrence.year.eq(TEST_YEAR), occurrence.id.in(TEST_IDS)),
    ).deleteAll()
  }

  beforeAll(async () => {
    const details = await listOccurrenceDetails()
    const first = details.find((detail) =>
      details.some((other) => other.courseId === detail.courseId && other.courseUnitId !== detail.courseUnitId),
    )
    const secondUnit = first
      ? details.find((detail) => detail.courseId === first.courseId && detail.courseUnitId !== first.courseUnitId)
      : undefined
    const otherCourse = first ? details.find((detail) => detail.courseId !== first.courseId) : undefined

    if (!first || !secondUnit || !otherCourse) {
      throw new Error('Run `bun run db:seed:demo` before the database tests')
    }

    fixtures = [
      { courseId: first.courseId, courseUnitId: first.courseUnitId },
      { courseId: secondUnit.courseId, courseUnitId: secondUnit.courseUnitId },
      { courseId: otherCourse.courseId, courseUnitId: otherCourse.courseUnitId },
    ]
    await cleanup()
  })

  afterAll(async () => {
    await cleanup()
  })

  it('counts distinct courses and occurrences per term', async () => {
    await db.orm.public.Occurrence.createAll(
      [SAME_COURSE_FIRST_ID, SAME_COURSE_SECOND_ID, OTHER_COURSE_ID].map((id, index) => ({
        id,
        year: TEST_YEAR,
        ...fixtures[index]!,
        semester: 1,
        ects: 6,
        url: `https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=${id}`,
        classesSyncedAt: index === 0 ? Temporal.Now.instant() : null,
      })),
    )

    expect(await occurrences.countForTerm(TEST_YEAR, 1)).toEqual({ courses: 2, occurrences: 3, classesSynced: 1 })
    expect(await occurrences.countForTerm(TEST_YEAR, 2)).toEqual({ courses: 0, occurrences: 0, classesSynced: 0 })
    expect(await occurrences.countForTerm(1899, 1)).toEqual({ courses: 0, occurrences: 0, classesSynced: 0 })
  })
})
