import type { StudentCourseMetadataRepository } from '@/domain/ports/student-course-metadata.repository'
import type { Db } from '@/infrastructure/database/prisma'

/** Prisma implementation of `StudentCourseMetadataRepository`. */
export function createStudentCourseMetadataRepository({ db }: { db: Db }): StudentCourseMetadataRepository {
  return {
    // GET /v1/students/:nmec/courses/:courseId/metadata — (nmec, courseId) is the primary key.
    async find(nmec, courseId) {
      const row = await db.orm.public.StudentCourseMetadata.where({ nmec, courseId })
        .select('courseId', 'festId')
        .first()

      return row ?? null
    },

    // Refresh replaces only that student's rows: the table is a pure cache, so
    // a course the student no longer has must not keep an old fest_id. The
    // user-row lock serializes two concurrent refreshes for the same student.
    async replaceForStudent(nmec, rows) {
      const uniqueRows = [...new Map(rows.map((row) => [row.courseId, row] as const)).values()]

      return db.transaction(async (tx) => {
        const user = await tx.orm.public.User.where({ id: nmec }).forNoKeyUpdate().select('id').first()
        if (!user) throw new Error(`User ${nmec} not found`)

        await tx.orm.public.StudentCourseMetadata.where({ nmec }).deleteAll()
        if (uniqueRows.length > 0) {
          await tx.orm.public.StudentCourseMetadata.createAll(
            uniqueRows.map((row) => ({ nmec, courseId: row.courseId, festId: row.festId })),
          )
        }

        return { written: uniqueRows.length }
      })
    },
  }
}
