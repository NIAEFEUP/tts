import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'

import { createStudentCourseMetadataRepository } from '@/infrastructure/database/repositories/prisma-student-course-metadata.repository'
import { db } from '@/infrastructure/database/prisma'
import { describeDb } from './support/db-test-utils'

const STUDENT = '900000104'
const OTHER_STUDENT = '900000105'

describeDb('student course metadata repository', () => {
  const repository = createStudentCourseMetadataRepository({ db })
  let courses: Array<{ id: number }>

  const cleanup = async () => {
    await db.orm.public.StudentCourseMetadata.where((row) => row.nmec.in([STUDENT, OTHER_STUDENT])).deleteAll()
    await db.orm.public.User.where((row) => row.id.in([STUDENT, OTHER_STUDENT])).deleteAll()
  }

  beforeAll(async () => {
    courses = await db.orm.public.Course.select('id')
      .orderBy((course) => course.id.asc())
      .all()
    if (courses.length < 2) throw new Error('Run `bun run db:seed:demo` before the database tests')
  })

  beforeEach(async () => {
    await cleanup()
    await db.orm.public.User.createAll([
      { id: STUDENT, name: 'Metadata Student' },
      { id: OTHER_STUDENT, name: 'Other Metadata Student' },
    ])
  })

  afterAll(cleanup)

  it('replaces only that student rows and reports the rows written', async () => {
    await repository.replaceForStudent(OTHER_STUDENT, [{ courseId: courses[0]!.id, festId: 7 }])

    const result = await repository.replaceForStudent(STUDENT, [
      { courseId: courses[0]!.id, festId: 100 },
      { courseId: courses[1]!.id, festId: 200 },
    ])

    expect(result).toEqual({ written: 2 })
    expect(await repository.find(STUDENT, courses[0]!.id)).toEqual({ courseId: courses[0]!.id, festId: 100 })
    expect(await repository.find(STUDENT, courses[1]!.id)).toEqual({ courseId: courses[1]!.id, festId: 200 })
    expect(await repository.find(OTHER_STUDENT, courses[0]!.id)).toEqual({ courseId: courses[0]!.id, festId: 7 })
  })

  it('replaces the previous set without duplicate-key errors and drops courses no longer present', async () => {
    await repository.replaceForStudent(STUDENT, [
      { courseId: courses[0]!.id, festId: 100 },
      { courseId: courses[1]!.id, festId: 200 },
    ])

    expect(await repository.replaceForStudent(STUDENT, [{ courseId: courses[0]!.id, festId: 101 }])).toEqual({
      written: 1,
    })
    expect(await repository.replaceForStudent(STUDENT, [{ courseId: courses[0]!.id, festId: 102 }])).toEqual({
      written: 1,
    })

    expect(await repository.find(STUDENT, courses[0]!.id)).toEqual({ courseId: courses[0]!.id, festId: 102 })
    expect(await repository.find(STUDENT, courses[1]!.id)).toBeNull()
  })

  it('clears the student cache for an empty replacement', async () => {
    await repository.replaceForStudent(STUDENT, [{ courseId: courses[0]!.id, festId: 100 }])

    expect(await repository.replaceForStudent(STUDENT, [])).toEqual({ written: 0 })
    expect(await repository.find(STUDENT, courses[0]!.id)).toBeNull()
  })

  it('deduplicates rows for the same course', async () => {
    expect(
      await repository.replaceForStudent(STUDENT, [
        { courseId: courses[0]!.id, festId: 100 },
        { courseId: courses[0]!.id, festId: 101 },
      ]),
    ).toEqual({ written: 1 })
    expect(await repository.find(STUDENT, courses[0]!.id)).toEqual({ courseId: courses[0]!.id, festId: 101 })
  })

  it('rejects a student that does not exist', async () => {
    await expect(repository.replaceForStudent('900000999', [{ courseId: courses[0]!.id, festId: 1 }])).rejects.toThrow(
      'User 900000999 not found',
    )
  })
})
