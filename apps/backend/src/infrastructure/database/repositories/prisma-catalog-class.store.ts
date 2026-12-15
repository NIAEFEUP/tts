import { and } from '@prisma/orm-postgres/orm-client'

import type {
  CatalogClassStore,
  CatalogClassWriteCounts,
  CatalogOccurrence,
  OccurrenceSchedule,
} from '@/domain/ports/catalog-class-sync'
import { occurrenceScheduleHash } from '@/domain/services/occurrence-schedule-hash'
import type { Db } from '@/infrastructure/database/prisma'

import { professorChanges, slotChanged } from './catalog-class-diff'
import { toCourseUnitSemester } from './course-unit-mapper'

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

/**
 * Prisma implementation of the catalog class/slot store.
 *
 * Upserts classes, slots and professors, then prunes the schedule rows Sigarra
 * no longer reports for the classes it still returns. It never deletes a class,
 * enrollment, exchange or session. Every row is looked up before it is written,
 * so an unchanged re-run is a true no-op — unchanged rows are not touched and
 * their `updatedAt` stays put.
 */
export function createCatalogClassStore({ db }: { db: Db }): CatalogClassStore {
  return {
    async listOccurrences({ year, courseIds }) {
      let query = db.orm.public.Occurrence.where((occurrence) => occurrence.year.eq(year))

      if (courseIds && courseIds.length > 0) {
        query = query.where((occurrence) => occurrence.courseId.in([...courseIds]))
      }

      const rows = await query
        .select('id', 'year', 'courseId', 'semester')
        .orderBy((occurrence) => occurrence.id.asc())
        .all()

      return rows.map((row): CatalogOccurrence => ({
        id: row.id,
        year: row.year,
        courseId: row.courseId,
        semester: toCourseUnitSemester(row.semester),
      }))
    },

    async applySchedule(occurrence, schedule: OccurrenceSchedule) {
      if (schedule.lessons.length === 0) return { ...ZERO_COUNTS }

      const seenLessonIds = new Set<number>()
      for (const lesson of schedule.lessons) {
        if (seenLessonIds.has(lesson.id)) {
          throw new Error(`Occurrence ${occurrence.id} schedule repeats lesson ${lesson.id}`)
        }
        seenLessonIds.add(lesson.id)
      }
      const freshSlotIds = [...seenLessonIds]
      const hash = occurrenceScheduleHash(schedule)

      return db.transaction(async (tx) => {
        const counts: CatalogClassWriteCounts = { ...ZERO_COUNTS }

        const storedOccurrence = await tx.orm.public.Occurrence.where({
          id: occurrence.id,
          year: occurrence.year,
        })
          .select('hash')
          .first()
        if (!storedOccurrence) {
          throw new Error(`Occurrence (${occurrence.id}, ${occurrence.year}) was not found`)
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
          }

          for (const name of lesson.classNames) {
            const classId = classIdByName.get(name)
            if (classId === undefined) throw new Error(`Class ${name} was not created for occurrence ${occurrence.id}`)

            const storedLink = await tx.orm.public.SlotClass.where({ slotId: lesson.id, classId }).first()
            if (storedLink) continue

            await tx.orm.public.SlotClass.create({ slotId: lesson.id, classId })
            counts.slotClasses++
          }

          for (const professor of lesson.professors) {
            const storedProfessor = await tx.orm.public.Professor.where({ id: professor.id }).first()

            if (!storedProfessor) {
              await tx.orm.public.Professor.create({
                id: professor.id,
                acronym: professor.acronym,
                name: professor.name,
              })
              counts.professors++
            } else {
              const changes = professorChanges(storedProfessor, professor)
              if (changes) {
                await tx.orm.public.Professor.where({ id: professor.id }).update(changes)
                counts.updatedProfessors++
              }
            }

            const storedLink = await tx.orm.public.SlotProfessor.where({
              slotId: lesson.id,
              professorId: professor.id,
            }).first()
            if (storedLink) continue

            await tx.orm.public.SlotProfessor.create({ slotId: lesson.id, professorId: professor.id })
            counts.slotProfessors++
          }
        }

        // A lesson that survives for only some of its classes (the later
        // sample moved the others) must not keep links to the classes it no
        // longer serves: the slot stays fresh, so the prune below would leave
        // those stale associations in place.
        for (const lesson of schedule.lessons) {
          const classIds = new Set(
            lesson.classNames.map((name) => classIdByName.get(name)).filter((id): id is number => id !== undefined),
          )
          const links = await tx.orm.public.SlotClass.where({ slotId: lesson.id }).select('classId').all()
          const stale = links.map((link) => link.classId).filter((id) => !classIds.has(id))
          if (stale.length === 0) continue

          counts.removedSlotClasses += await tx.orm.public.SlotClass.where((link) =>
            and(link.slotId.eq(lesson.id), link.classId.in(stale)),
          ).deleteAndCount()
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

        if (storedOccurrence.hash !== hash) {
          await tx.orm.public.Occurrence.where({
            id: occurrence.id,
            year: occurrence.year,
          }).update({ hash })
        }

        return counts
      })
    },
  }
}
