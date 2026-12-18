import { and } from '@prisma/orm-postgres/orm-client'

import type {
  CatalogClassSyncState,
  CatalogClassSyncStore,
  CatalogClassWriteCounts,
  CatalogOccurrence,
  OccurrenceSchedule,
} from '@/domain/ports/catalog-class-sync'
import { occurrenceScheduleHash } from '@/domain/services/occurrence-schedule-hash'
import type { Db } from '@/infrastructure/database/prisma'

import { professorChanges, slotChanged } from './catalog-class-diff'
import { toCourseUnitSemester } from './course-unit-mapper'

type CatalogTx = Parameters<Parameters<Db['transaction']>[0]>[0]

async function occurrenceHashFromDatabase(tx: CatalogTx, target: { id: number; year: number }): Promise<string> {
  const classes = await tx.orm.public.Class.where((classRow) =>
    and(classRow.occurrenceId.eq(target.id), classRow.occurrenceYear.eq(target.year)),
  )
    .select('id', 'name')
    .all()
  if (classes.length === 0) return occurrenceScheduleHash({ lessons: [] })

  const classNamesById = new Map(classes.map((classRow) => [classRow.id, classRow.name] as const))
  const slotClassLinks = await tx.orm.public.SlotClass.where((link) => link.classId.in(classes.map((row) => row.id)))
    .select('slotId', 'classId')
    .all()
  if (slotClassLinks.length === 0) return occurrenceScheduleHash({ lessons: [] })

  const slotIds = [...new Set(slotClassLinks.map((link) => link.slotId))]
  const [slots, slotProfessorLinks] = await Promise.all([
    tx.orm.public.ScheduleSlot.where((slot) => slot.id.in(slotIds)).all(),
    tx.orm.public.SlotProfessor.where((link) => link.slotId.in(slotIds)).all(),
  ])
  const professorIds = [...new Set(slotProfessorLinks.map((link) => link.professorId))]
  const professors =
    professorIds.length === 0
      ? []
      : await tx.orm.public.Professor.where((professor) => professor.id.in(professorIds)).all()

  const classNamesBySlotId = new Map<number, string[]>()
  for (const link of slotClassLinks) {
    const name = classNamesById.get(link.classId)
    if (name === undefined) continue
    const names = classNamesBySlotId.get(link.slotId)
    if (names) names.push(name)
    else classNamesBySlotId.set(link.slotId, [name])
  }

  const professorById = new Map(professors.map((professor) => [professor.id, professor] as const))
  const professorIdsBySlotId = new Map<number, number[]>()
  for (const link of slotProfessorLinks) {
    const ids = professorIdsBySlotId.get(link.slotId)
    if (ids) ids.push(link.professorId)
    else professorIdsBySlotId.set(link.slotId, [link.professorId])
  }

  return occurrenceScheduleHash({
    lessons: slots.map((slot) => ({
      id: slot.id,
      lessonType: slot.lessonType,
      dayOfWeek: slot.dayOfWeek,
      startMinute: slot.startMinute,
      durationMin: slot.durationMin,
      location: slot.location,
      classNames: classNamesBySlotId.get(slot.id) ?? [],
      professors: (professorIdsBySlotId.get(slot.id) ?? []).flatMap((id) => {
        const professor = professorById.get(id)
        return professor ? [{ id: professor.id, acronym: professor.acronym, name: professor.name }] : []
      }),
    })),
  })
}

async function occurrencesUsingClassIds(
  tx: CatalogTx,
  classIds: Iterable<number>,
): Promise<Array<{ id: number; year: number }>> {
  const ids = [...classIds]
  if (ids.length === 0) return []

  const classes = await tx.orm.public.Class.where((classRow) => classRow.id.in(ids))
    .select('occurrenceId', 'occurrenceYear')
    .all()
  const seen = new Set<string>()
  const occurrences: Array<{ id: number; year: number }> = []
  for (const classRow of classes) {
    const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
    if (seen.has(key)) continue
    seen.add(key)
    occurrences.push({ id: classRow.occurrenceId, year: classRow.occurrenceYear })
  }
  return occurrences
}

async function occurrencesUsingProfessors(
  tx: CatalogTx,
  professorIds: Iterable<number>,
): Promise<Array<{ id: number; year: number }>> {
  const ids = [...professorIds]
  if (ids.length === 0) return []

  const slotIds = [
    ...new Set(
      (
        await tx.orm.public.SlotProfessor.where((link) => link.professorId.in(ids))
          .select('slotId')
          .all()
      ).map((link) => link.slotId),
    ),
  ]
  if (slotIds.length === 0) return []

  const classIds = [
    ...new Set(
      (
        await tx.orm.public.SlotClass.where((link) => link.slotId.in(slotIds))
          .select('classId')
          .all()
      ).map((link) => link.classId),
    ),
  ]
  return occurrencesUsingClassIds(tx, classIds)
}

async function occurrencesUsingSlots(
  tx: CatalogTx,
  slotIds: Iterable<number>,
): Promise<Array<{ id: number; year: number }>> {
  const ids = [...slotIds]
  if (ids.length === 0) return []

  const classIds = [
    ...new Set(
      (
        await tx.orm.public.SlotClass.where((link) => link.slotId.in(ids))
          .select('classId')
          .all()
      ).map((link) => link.classId),
    ),
  ]
  return occurrencesUsingClassIds(tx, classIds)
}

const ZERO_COUNTS: CatalogClassWriteCounts = {
  classes: 0,
  slots: 0,
  updatedSlots: 0,
  professors: 0,
  updatedProfessors: 0,
  slotClasses: 0,
  slotProfessors: 0,
  removedSlots: 0,
  removedSlotClasses: 0,
  removedSlotProfessors: 0,
}

type InstantLike = { epochMilliseconds: number }

function toDate(value: InstantLike | null): Date | null {
  return value === null ? null : new Date(value.epochMilliseconds)
}

function sigarraFacultyFromUrl(url: string): string | null {
  let pathname: string
  try {
    pathname = new URL(url).pathname
  } catch {
    return null
  }
  const [faculty] = pathname.split('/').filter(Boolean)
  return faculty ? faculty.toLowerCase() : null
}

const MAX_APPLY_ATTEMPTS = 3

function isRetryableTransactionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const sqlState = (error as { sqlState?: unknown }).sqlState
  return sqlState === '40P01' || sqlState === '40001'
}

/**
 * Prisma implementation of the catalog class/slot store.
 *
 * Upserts classes, slots and professors, then prunes the schedule rows Sigarra
 * no longer reports for the classes it still returns. It never deletes a class,
 * enrollment, exchange or session. Every row is looked up before it is written,
 * so an unchanged re-run is a true no-op — unchanged rows are not touched and
 * their `updatedAt` stays put.
 */
export function createCatalogClassStore({ db }: { db: Db }): CatalogClassSyncStore {
  return {
    async getSyncState(id, year): Promise<CatalogClassSyncState | null> {
      const plan = db.raw.sql`
        SELECT
          "id",
          "year",
          "courseId",
          "semester",
          "url",
          "classesSyncedAt",
          "classesSyncAttemptedAt",
          "classesSyncLockedUntil",
          now() AS "now"
        FROM "Occurrence"
        WHERE "id" = ${id} AND "year" = ${year}
      `
        .returnsRow({
          id: 'pg/int4@1',
          year: 'pg/int4@1',
          courseId: 'pg/int4@1',
          semester: 'pg/int4@1',
          url: 'pg/text@1',
          classesSyncedAt: { codecId: 'pg/timestamptz-temporal@1', nullable: true },
          classesSyncAttemptedAt: { codecId: 'pg/timestamptz-temporal@1', nullable: true },
          classesSyncLockedUntil: { codecId: 'pg/timestamptz-temporal@1', nullable: true },
          now: 'pg/timestamptz-temporal@1',
        })
        .build()
      const [row] = await db.runtime().query(plan)
      if (!row) return null

      return {
        occurrence: {
          id: row.id,
          year: row.year,
          courseId: row.courseId,
          semester: toCourseUnitSemester(row.semester),
          faculty: sigarraFacultyFromUrl(row.url),
        },
        classesSyncedAt: toDate(row.classesSyncedAt),
        classesSyncAttemptedAt: toDate(row.classesSyncAttemptedAt),
        classesSyncLockedUntil: toDate(row.classesSyncLockedUntil),
        now: toDate(row.now)!,
      }
    },

    async claimSync(id, year, leaseMs) {
      return db.transaction(async (tx) => {
        const plan = db.raw.sql`
          UPDATE "Occurrence"
          SET "classesSyncLockedUntil" = date_trunc('milliseconds', clock_timestamp())
            + (${leaseMs}::double precision * interval '1 millisecond')
          WHERE "id" = ${id} AND "year" = ${year}
            AND ("classesSyncLockedUntil" IS NULL OR "classesSyncLockedUntil" < clock_timestamp())
        `
          .affectedCount()
          .build()
        if ((await tx.execute(plan)).affectedRows === 0) return null

        const row = await tx.orm.public.Occurrence.where({ id, year }).select('classesSyncLockedUntil').first()
        return row ? toDate(row.classesSyncLockedUntil) : null
      })
    },

    async finishSync(id, year, lockedUntil) {
      return db.transaction(async (tx) => {
        const plan = db.raw.sql`
          UPDATE "Occurrence"
          SET "classesSyncAttemptedAt" = now(),
              "classesSyncLockedUntil" = NULL
          WHERE "id" = ${id} AND "year" = ${year}
            AND "classesSyncLockedUntil" = ${lockedUntil.toISOString()}::timestamptz
        `
          .affectedCount()
          .build()
        if ((await tx.execute(plan)).affectedRows === 0) return null

        const row = await tx.orm.public.Occurrence.where({ id, year }).select('classesSyncAttemptedAt').first()
        return row ? toDate(row.classesSyncAttemptedAt) : null
      })
    },

    async releaseSync(id, year, lockedUntil) {
      const plan = db.raw.sql`
        UPDATE "Occurrence"
        SET "classesSyncLockedUntil" = NULL
        WHERE "id" = ${id} AND "year" = ${year}
          AND "classesSyncLockedUntil" = ${lockedUntil.toISOString()}::timestamptz
      `
        .affectedCount()
        .build()

      await db.transaction(async (tx) => {
        await tx.execute(plan)
      })
    },

    async listOccurrences({ year, courseIds }) {
      let query = db.orm.public.Occurrence.where((occurrence) => occurrence.year.eq(year))

      if (courseIds && courseIds.length > 0) {
        query = query.where((occurrence) => occurrence.courseId.in([...courseIds]))
      }

      const rows = await query
        .select('id', 'year', 'courseId', 'semester', 'url')
        .orderBy((occurrence) => occurrence.id.asc())
        .all()

      return rows.map((row): CatalogOccurrence => ({
        id: row.id,
        year: row.year,
        courseId: row.courseId,
        semester: toCourseUnitSemester(row.semester),
        faculty: sigarraFacultyFromUrl(row.url),
      }))
    },

    async applySchedule(occurrence, schedule: OccurrenceSchedule, options) {
      if (schedule.lessons.length === 0) return { ...ZERO_COUNTS }

      const seenLessonIds = new Set<number>()
      for (const lesson of schedule.lessons) {
        if (seenLessonIds.has(lesson.id)) {
          throw new Error(`Occurrence ${occurrence.id} schedule repeats lesson ${lesson.id}`)
        }
        seenLessonIds.add(lesson.id)
      }
      const freshSlotIds = [...seenLessonIds]

      const apply = () =>
        db.transaction(async (tx) => {
          const counts: CatalogClassWriteCounts = { ...ZERO_COUNTS }
          const changedProfessorIds = new Set<number>()
          const changedSlotIds = new Set<number>()

          const storedOccurrence = await tx.orm.public.Occurrence.where({
            id: occurrence.id,
            year: occurrence.year,
          })
            .select('id')
            .first()
          if (!storedOccurrence) {
            throw new Error(`Occurrence (${occurrence.id}, ${occurrence.year}) was not found`)
          }

          if (options?.lockedUntil) {
            // A no-op UPDATE takes the occurrence row lock so a concurrent
            // claimSync waits until this transaction commits; affectedRows = 0
            // means the lease expired and was reclaimed by another worker.
            const lease = db.raw.sql`
            UPDATE "Occurrence"
            SET "classesSyncLockedUntil" = "classesSyncLockedUntil"
            WHERE "id" = ${occurrence.id} AND "year" = ${occurrence.year}
              AND "classesSyncLockedUntil" = ${options.lockedUntil.toISOString()}::timestamptz
          `
              .affectedCount()
              .build()
            const result = await tx.execute(lease)
            if (result.affectedRows === 0) {
              throw new Error(`Occurrence (${occurrence.id}, ${occurrence.year}) class sync lease was lost`)
            }
          }

          const storedClasses = await tx.orm.public.Class.where((classRow) =>
            and(classRow.occurrenceId.eq(occurrence.id), classRow.occurrenceYear.eq(occurrence.year)),
          ).all()
          const classIdByName = new Map(storedClasses.map((classRow) => [classRow.name, classRow.id] as const))

          for (const name of new Set(schedule.lessons.flatMap((lesson) => lesson.classNames))) {
            if (classIdByName.has(name)) continue

            const created = await tx.orm.public.Class.create({
              name,
              occurrenceId: occurrence.id,
              occurrenceYear: occurrence.year,
            })
            classIdByName.set(name, created.id)
            counts.classes++
          }

          const scheduledClassIds: number[] = []
          for (const name of new Set(schedule.lessons.flatMap((lesson) => lesson.classNames))) {
            const classId = classIdByName.get(name)
            if (classId === undefined) throw new Error(`Class ${name} was not created for occurrence ${occurrence.id}`)
            scheduledClassIds.push(classId)
          }

          for (const lesson of schedule.lessons) {
            const storedSlot = await tx.orm.public.ScheduleSlot.where({ id: lesson.id }).first()

            if (!storedSlot) {
              await tx.orm.public.ScheduleSlot.create({
                id: lesson.id,
                lessonType: lesson.lessonType,
                dayOfWeek: lesson.dayOfWeek,
                startMinute: lesson.startMinute,
                durationMin: lesson.durationMin,
                location: lesson.location,
              })
              counts.slots++
            } else if (slotChanged(storedSlot, lesson)) {
              await tx.orm.public.ScheduleSlot.where({ id: lesson.id }).update({
                lessonType: lesson.lessonType,
                dayOfWeek: lesson.dayOfWeek,
                startMinute: lesson.startMinute,
                durationMin: lesson.durationMin,
                location: lesson.location,
              })
              counts.updatedSlots++
              changedSlotIds.add(lesson.id)
            }

            for (const name of lesson.classNames) {
              const classId = classIdByName.get(name)
              if (classId === undefined)
                throw new Error(`Class ${name} was not created for occurrence ${occurrence.id}`)

              const storedLink = await tx.orm.public.SlotClass.where({ slotId: lesson.id, classId }).first()
              if (storedLink) continue

              await tx.orm.public.SlotClass.create({ slotId: lesson.id, classId })
              counts.slotClasses++
            }

            for (const professor of lesson.professors) {
              const inserted = await tx.orm.public.Professor.createAndCount(
                [{ id: professor.id, acronym: professor.acronym, name: professor.name }],
                { onConflict: 'skip' },
              )

              if (inserted > 0) {
                counts.professors += inserted
              } else {
                const storedProfessor = await tx.orm.public.Professor.where({ id: professor.id }).first()
                if (!storedProfessor) {
                  throw new Error(`Professor ${professor.id} was not found after insert conflict`)
                }

                const changes = professorChanges(storedProfessor, professor)
                if (changes) {
                  await tx.orm.public.Professor.where({ id: professor.id }).update(changes)
                  counts.updatedProfessors++
                  if (changes.acronym !== undefined) changedProfessorIds.add(professor.id)
                }
              }

              const storedLink = await tx.orm.public.SlotProfessor.where({
                slotId: lesson.id,
                professorId: professor.id,
              }).first()
              if (storedLink) continue

              await tx.orm.public.SlotProfessor.create({ slotId: lesson.id, professorId: professor.id })
              counts.slotProfessors++
              changedSlotIds.add(lesson.id)
            }
          }

          // A fresh slot must not keep associations to classes or professors the
          // lesson no longer serves: the slot stays fresh, so the stale-slot
          // prune below would leave those associations in place. Restrict the
          // class cleanup to this occurrence's classes so a slot shared with
          // another occurrence keeps that occurrence's links.
          const occurrenceClassIds = new Set(classIdByName.values())
          for (const lesson of schedule.lessons) {
            const classIds = new Set(
              lesson.classNames.map((name) => classIdByName.get(name)).filter((id): id is number => id !== undefined),
            )
            const classLinks = await tx.orm.public.SlotClass.where({ slotId: lesson.id }).select('classId').all()
            const staleClassIds = classLinks
              .map((link) => link.classId)
              .filter((id) => occurrenceClassIds.has(id) && !classIds.has(id))
            if (staleClassIds.length > 0) {
              counts.removedSlotClasses += await tx.orm.public.SlotClass.where((link) =>
                and(link.slotId.eq(lesson.id), link.classId.in(staleClassIds)),
              ).deleteAndCount()
            }

            const professorIds = new Set(lesson.professors.map((professor) => professor.id))
            const professorLinks = await tx.orm.public.SlotProfessor.where({ slotId: lesson.id })
              .select('professorId')
              .all()
            const staleProfessorIds = professorLinks
              .map((link) => link.professorId)
              .filter((id) => !professorIds.has(id))
            if (staleProfessorIds.length > 0) {
              counts.removedSlotProfessors += await tx.orm.public.SlotProfessor.where((link) =>
                and(link.slotId.eq(lesson.id), link.professorId.in(staleProfessorIds)),
              ).deleteAndCount()
              changedSlotIds.add(lesson.id)
            }
          }

          if (scheduledClassIds.length > 0) {
            // Sigarra is the source of truth for the classes it still reports: drop
            // links to lessons absent from both sampled weeks, then the slots left
            // without any class. Restricting cleanup to `scheduledClassIds` keeps
            // links for part-term classes that the sampled weeks missed from being
            // mistaken for stale ones.
            const staleLinks = await tx.orm.public.SlotClass.where((link) =>
              and(link.classId.in(scheduledClassIds), link.slotId.notIn(freshSlotIds)),
            )
              .select('slotId')
              .all()

            if (staleLinks.length > 0) {
              counts.removedSlotClasses += await tx.orm.public.SlotClass.where((link) =>
                and(link.classId.in(scheduledClassIds), link.slotId.notIn(freshSlotIds)),
              ).deleteAndCount()

              const staleSlotIds = [...new Set(staleLinks.map((link) => link.slotId))]
              const orphanedSlotIds: number[] = []
              for (const slotId of staleSlotIds) {
                const remainingLink = await tx.orm.public.SlotClass.where({ slotId }).first()
                if (!remainingLink) orphanedSlotIds.push(slotId)
              }

              if (orphanedSlotIds.length > 0) {
                counts.removedSlotProfessors = await tx.orm.public.SlotProfessor.where((link) =>
                  link.slotId.in(orphanedSlotIds),
                ).deleteAndCount()
                counts.removedSlots = await tx.orm.public.ScheduleSlot.where((slot) =>
                  slot.id.in(orphanedSlotIds),
                ).deleteAndCount()
              }
            }
          }

          const targets = new Map<string, { id: number; year: number }>()
          targets.set(`${occurrence.id}:${occurrence.year}`, { id: occurrence.id, year: occurrence.year })
          for (const target of await occurrencesUsingProfessors(tx, changedProfessorIds)) {
            targets.set(`${target.id}:${target.year}`, target)
          }
          // Calendar event slots can be shared by several occurrences, so a
          // slot edit or professor-link change alters their schedules too.
          for (const target of await occurrencesUsingSlots(tx, changedSlotIds)) {
            targets.set(`${target.id}:${target.year}`, target)
          }

          const orderedTargets = [...targets.values()].sort((a, b) => a.year - b.year || a.id - b.id)
          for (const target of orderedTargets) {
            // Lock the occurrence before reading its schedule: a no-op update
            // waits for any concurrent refresh holding this occurrence's row,
            // so the hash below is computed from the post-commit schedule
            // instead of overwriting a newer hash with stale data.
            const lock = db.raw.sql`
              UPDATE "Occurrence"
              SET "hash" = "hash"
              WHERE "id" = ${target.id} AND "year" = ${target.year}
            `
              .affectedCount()
              .build()
            if ((await tx.execute(lock)).affectedRows === 0) {
              throw new Error(`Occurrence (${target.id}, ${target.year}) was not found`)
            }

            const stored = await tx.orm.public.Occurrence.where({
              id: target.id,
              year: target.year,
            })
              .select('hash')
              .first()
            if (!stored) throw new Error(`Occurrence (${target.id}, ${target.year}) was not found`)

            const hash = await occurrenceHashFromDatabase(tx, target)
            if (stored.hash !== hash) {
              await tx.orm.public.Occurrence.where({
                id: target.id,
                year: target.year,
              }).update({ hash })
            }
          }

          // A non-empty apply is a successful sync of the target occurrence:
          // stamp both the TTL anchor and the attempt with the DB clock, so the
          // CLI warm-up and lazy refresh share the same freshness semantics.
          const stamp = db.raw.sql`
          UPDATE "Occurrence"
          SET "classesSyncedAt" = now(), "classesSyncAttemptedAt" = now()
          WHERE "id" = ${occurrence.id} AND "year" = ${occurrence.year}
        `
            .affectedCount()
            .build()
          await tx.execute(stamp)

          return counts
        })

      // Two applies sharing a professor can deadlock between the professor row
      // and the hash repair of each other's occurrence. Retry the full
      // transaction; the lease fence is re-checked on every attempt.
      for (let attempt = 1; ; attempt++) {
        try {
          return await apply()
        } catch (error) {
          if (attempt < MAX_APPLY_ATTEMPTS && isRetryableTransactionError(error)) continue
          throw error
        }
      }
    },
  }
}
