import { afterAll, beforeAll, expect, it } from 'bun:test'

import { db } from '@/infrastructure/database/prisma'

import { describeDb } from './support/db-test-utils'

// Exercises the real PostgreSQL unique constraint on
// (courseUnitId, year, courseId, semester): two occurrences for one unit/year
// are legal when their semesters differ, while a second occurrence in the same
// semester must be rejected by the database, not only by the dump validator.
// Needs a seeded PostgreSQL database; run with `bun run test:db`.
const TEST_YEAR = 1900
const TEST_IDS = [900000001, 900000002, 900000003]

describeDb('occurrence semester uniqueness against the database', () => {
  let courseUnitId = 0
  let courseId = 0

  const occurrence = (id: number, semester: 1 | 2) => ({
    id,
    year: TEST_YEAR,
    courseUnitId,
    courseId,
    semester,
    ects: 6,
    url: `https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=${id}`,
  })

  async function cleanup() {
    await db.orm.public.Occurrence.where((row) => row.id.in(TEST_IDS)).deleteAll()
  }

  beforeAll(async () => {
    const unit = await db.orm.public.CourseUnit.select('id', 'courseId')
      .orderBy((row) => row.id.asc())
      .first()
    if (!unit) throw new Error('Run `bun run db:seed:demo` before the database tests')
    courseUnitId = unit.id
    courseId = unit.courseId
    await cleanup()
  })

  afterAll(async () => {
    await cleanup()
  })

  it('accepts one occurrence per semester and rejects a duplicate semester', async () => {
    await db.orm.public.Occurrence.create(occurrence(TEST_IDS[0], 1))
    await db.orm.public.Occurrence.create(occurrence(TEST_IDS[1], 2))

    let error: unknown
    try {
      await db.orm.public.Occurrence.create(occurrence(TEST_IDS[2], 1))
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(Error)

    const rows = await db.orm.public.Occurrence.where((row) => row.id.in(TEST_IDS))
      .select('id', 'semester')
      .all()
    expect(rows.map((row) => row.semester).sort()).toEqual([1, 2])
  })
})
