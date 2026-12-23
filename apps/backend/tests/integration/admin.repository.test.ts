import { afterAll, beforeAll, expect, it } from 'bun:test'

import { db } from '@/infrastructure/database/prisma'
import { createAdminRepository } from '@/infrastructure/database/repositories/prisma-admin.repository'

import { createTestUsers, deleteTestUsers, describeDb, listOccurrenceDetails } from './support/db-test-utils'

const ADMIN_ID = '900400001'
const PAST_COURSE_ID = 900400
const PAST_OCCURRENCE_ID = 900400

describeDb('admin repository (database)', () => {
  const admins = createAdminRepository({ db })

  async function removeTestData() {
    await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.Occurrence.where({ id: PAST_OCCURRENCE_ID }).deleteAll()
    await db.orm.public.Course.where({ id: PAST_COURSE_ID }).deleteAll()
    await deleteTestUsers([ADMIN_ID])
  }

  beforeAll(removeTestData)
  afterAll(removeTestData)

  it('regression #1098: labels occurrences of any academic year with their own course acronym', async () => {
    const [current] = await listOccurrenceDetails()
    if (!current) throw new Error('Run `bun run db:seed:demo` before the database tests')
    const currentCourse = await db.orm.public.Course.where({ id: current.courseId }).select('acronym').first()
    const pastYear = current.year - 1

    await createTestUsers([{ id: ADMIN_ID, name: 'DB Scope Admin', email: 'db-scope-admin@up.pt' }])
    await db.orm.public.Course.create({
      id: PAST_COURSE_ID,
      acronym: 'PAST',
      name: 'Past Course',
      courseType: 'L',
      year: pastYear,
      url: 'https://example.test/course',
    })
    await db.orm.public.Occurrence.create({
      id: PAST_OCCURRENCE_ID,
      year: pastYear,
      courseId: PAST_COURSE_ID,
      courseUnitId: current.courseUnitId,
      semester: 1,
      ects: 6,
      url: 'https://example.test/occurrence',
    })
    await db.orm.public.AdminOccurrence.createAll([
      { userId: ADMIN_ID, occurrenceId: PAST_OCCURRENCE_ID, occurrenceYear: pastYear },
      { userId: ADMIN_ID, occurrenceId: current.id, occurrenceYear: current.year },
    ])

    const occurrences = await admins.findOccurrencesByAdmin(ADMIN_ID)

    expect(occurrences).toMatchObject([
      { id: current.id, year: current.year, courseAcronym: currentCourse!.acronym },
      { id: PAST_OCCURRENCE_ID, year: pastYear, courseAcronym: 'PAST' },
    ])
  })
})
