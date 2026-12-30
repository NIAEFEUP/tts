import { Temporal } from 'temporal-polyfill'
import type {
  EnrollmentRepository,
  FillEnrollmentsResult,
  RefreshEnrollmentsResult,
  ReplaceEnrollmentsResult,
} from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'
import type { Db } from '@/infrastructure/database/prisma'
import { and } from '@prisma/orm-postgres/orm-client'

import { toCourseUnitSemester } from './course-unit-mapper'

type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0]

// Resolves every assignment to a local class before any enrollment row is
// touched. A missing class means the local catalog is behind Sigarra; wiping
// first would lose enrollments we cannot rebuild.
async function resolveClassIds(tx: Transaction, enrollments: ScheduleEnrollment[]) {
  const classIds = new Set<number>()
  const classIdsByOccurrence = new Map<string, Set<number>>()
  const missing: ScheduleEnrollment[] = []
  for (const enrollment of enrollments) {
    const matching = await tx.orm.public.Class.where((row) =>
      and(
        row.occurrenceId.eq(enrollment.occurrenceId),
        row.occurrenceYear.eq(enrollment.occurrenceYear),
        row.name.eq(enrollment.className),
      ),
    )
      .select('id')
      .first()

    if (matching) {
      classIds.add(matching.id)
      addToOccurrence(classIdsByOccurrence, enrollment, matching.id)
    } else missing.push(enrollment)
  }
  return { classIds, classIdsByOccurrence, missing }
}

type OccurrenceRef = { occurrenceId: number; occurrenceYear: number }

const occurrenceKey = ({ occurrenceId, occurrenceYear }: OccurrenceRef) => `${occurrenceId}:${occurrenceYear}`

function addToOccurrence(byOccurrence: Map<string, Set<number>>, occurrence: OccurrenceRef, classId: number) {
  const key = occurrenceKey(occurrence)
  const classIds = byOccurrence.get(key) ?? new Set<number>()
  classIds.add(classId)
  byOccurrence.set(key, classIds)
}

/**
 * Occurrences where TTS already applied an admin decision that the Sigarra
 * snapshot does not show yet. Approving a swap or an enrollment request only
 * writes locally; someone still has to make the change in Sigarra.
 */
async function findOccurrencesAheadOfSigarra(
  tx: Transaction,
  userId: string,
  local: ReadonlyMap<string, ReadonlySet<number>>,
  fresh: ReadonlyMap<string, ReadonlySet<number>>,
): Promise<Set<string>> {
  const ahead = new Set<string>()

  const moves = await tx.orm.public.ExchangeItem.where({ userId })
    .select('cycleId', 'occurrenceId', 'occurrenceYear', 'fromClassId', 'toClassId')
    .all()
  const pendingMoves = moves.filter((move) => {
    const localIds = local.get(occurrenceKey(move))
    const freshIds = fresh.get(occurrenceKey(move))
    return (
      localIds?.has(move.toClassId) &&
      !localIds.has(move.fromClassId) &&
      freshIds?.has(move.fromClassId) &&
      !freshIds.has(move.toClassId)
    )
  })
  if (pendingMoves.length > 0) {
    const approved = await tx.orm.public.ExchangeCycle.where((cycle) =>
      and(cycle.id.in(pendingMoves.map((move) => move.cycleId)), cycle.adminState.eq('TREATED')),
    )
      .select('id')
      .all()
    const approvedIds = new Set(approved.map((cycle) => cycle.id))
    for (const move of pendingMoves) if (approvedIds.has(move.cycleId)) ahead.add(occurrenceKey(move))
  }

  const requests = await tx.orm.public.EnrollmentRequest.where({ userId }).select('id').all()
  if (requests.length > 0) {
    const accepted = await tx.orm.public.EnrollmentRequestOption.where((option) =>
      and(option.requestId.in(requests.map((request) => request.id)), option.adminState.eq('TREATED')),
    )
      .select('occurrenceId', 'occurrenceYear', 'enrolling')
      .all()
    for (const option of accepted) {
      const key = occurrenceKey(option)
      // An accepted enrollment is ahead while only TTS has the occurrence, an
      // accepted drop while only Sigarra has it.
      if (local.has(key) === option.enrolling && fresh.has(key) !== option.enrolling) ahead.add(key)
    }
  }

  return ahead
}

export function createEnrollmentRepository({ db }: { db: Db }): EnrollmentRepository {
  return {
    // Whether the two students have a class in the same occurrence. An
    // occurrence is the `(occurrenceId, occurrenceYear)` pair: Sigarra reuses
    // the id across academic years, so the id alone would match the wrong year.
    async sharesOccurrence(userIdA, userIdB) {
      // A's enrollment and B's enrollment, joined through classes of one
      // occurrence. One row is enough to answer, so stop at the first.
      const plan = db.sql.public.Enrollment.as('a')
        .innerJoin(db.sql.public.Class.as('ca'), (f, fns) => fns.eq(f.ca.id, f.a.classId))
        .innerJoin(db.sql.public.Class.as('cb'), (f, fns) =>
          fns.and(fns.eq(f.cb.occurrenceId, f.ca.occurrenceId), fns.eq(f.cb.occurrenceYear, f.ca.occurrenceYear)),
        )
        .innerJoin(db.sql.public.Enrollment.as('b'), (f, fns) => fns.eq(f.b.classId, f.cb.id))
        .select((f) => ({ classId: f.a.classId }))
        .where((f, fns) => fns.and(fns.eq(f.a.userId, userIdA), fns.eq(f.b.userId, userIdB)))
        .limit(1)
        .build()

      const rows = await db.runtime().query(plan)
      return rows.length > 0
    },

    async isEnrolledInClass(userId, classId) {
      const enrollment = await db.orm.public.Enrollment.where({ userId, classId }).select('classId').first()
      return enrollment !== null
    },

    // Enrollment rows point at classes; the class carries the occurrence
    // `(id, year)` pair. Two steps keep the key semantics explicit and avoid
    // comparing a reused Sigarra id across academic years.
    async isEnrolledInOccurrence(userId, occurrenceId, occurrenceYear) {
      const enrollments = await db.orm.public.Enrollment.where({ userId }).select('classId').all()
      if (enrollments.length === 0) return false

      const enrollment = await db.orm.public.Class.where((classRow) =>
        classRow.id.in(enrollments.map((row) => row.classId)),
      )
        .where((classRow) => classRow.occurrenceId.eq(occurrenceId))
        .where((classRow) => classRow.occurrenceYear.eq(occurrenceYear))
        .first()

      return enrollment !== null
    },

    async findByUserId(userId) {
      const enrollments = await db.orm.public.Enrollment.where({ userId })
        .orderBy((enrollment) => enrollment.classId.asc())
        .all()

      if (enrollments.length === 0) return []

      const loadOrEmpty = async <T>(ids: number[], load: () => PromiseLike<T[]>): Promise<T[]> =>
        ids.length === 0 ? [] : await load()

      const classIds = [...new Set(enrollments.map((enrollment) => enrollment.classId))]
      const [classes, classSlots] = await Promise.all([
        db.orm.public.Class.where((classRow) => classRow.id.in(classIds))
          .orderBy((classRow) => classRow.id.asc())
          .all(),
        db.orm.public.SlotClass.where((slotClass) => slotClass.classId.in(classIds)).all(),
      ])
      const occurrenceIds = [...new Set(classes.map((classRow) => classRow.occurrenceId))]
      const slotIds = [...new Set(classSlots.map((slotClass) => slotClass.slotId))]
      const [occurrences, slots, slotProfessors] = await Promise.all([
        loadOrEmpty(occurrenceIds, () =>
          db.orm.public.Occurrence.where((occurrence) => occurrence.id.in(occurrenceIds)).all(),
        ),
        loadOrEmpty(slotIds, () =>
          db.orm.public.ScheduleSlot.where((slot) => slot.id.in(slotIds))
            .orderBy((slot) => slot.id.asc())
            .all(),
        ),
        loadOrEmpty(slotIds, () =>
          db.orm.public.SlotProfessor.where((slotProfessor) => slotProfessor.slotId.in(slotIds)).all(),
        ),
      ])
      const courseUnitIds = [...new Set(occurrences.map((occurrence) => occurrence.courseUnitId))]
      const professorIds = [...new Set(slotProfessors.map((slotProfessor) => slotProfessor.professorId))]
      const [courseUnits, professors] = await Promise.all([
        loadOrEmpty(courseUnitIds, () =>
          db.orm.public.CourseUnit.where((courseUnit) => courseUnit.id.in(courseUnitIds)).all(),
        ),
        loadOrEmpty(professorIds, () =>
          db.orm.public.Professor.where((professor) => professor.id.in(professorIds))
            .orderBy((professor) => professor.id.asc())
            .all(),
        ),
      ])

      const classesById = new Map(classes.map((classRow) => [classRow.id, classRow] as const))
      const occurrencesByKey = new Map(
        occurrences.map((occurrence) => [`${occurrence.id}:${occurrence.year}`, occurrence] as const),
      )
      const courseUnitsById = new Map(courseUnits.map((courseUnit) => [courseUnit.id, courseUnit] as const))
      const slotsById = new Map(slots.map((slot) => [slot.id, slot] as const))
      const professorsById = new Map(professors.map((professor) => [professor.id, professor] as const))

      const slotProfessorsBySlotId = new Map<number, typeof professors>()
      for (const slotProfessor of slotProfessors) {
        const professor = professorsById.get(slotProfessor.professorId)
        if (!professor) throw new Error(`Professor ${slotProfessor.professorId} not found`)

        const assigned = slotProfessorsBySlotId.get(slotProfessor.slotId)
        if (assigned) assigned.push(professor)
        else slotProfessorsBySlotId.set(slotProfessor.slotId, [professor])
      }

      const classSlotsByClassId = new Map<number, number[]>()
      for (const classSlot of classSlots) {
        const assigned = classSlotsByClassId.get(classSlot.classId)
        if (assigned) assigned.push(classSlot.slotId)
        else classSlotsByClassId.set(classSlot.classId, [classSlot.slotId])
      }
      for (const slotIds of classSlotsByClassId.values()) slotIds.sort((a, b) => a - b)

      return enrollments.map((enrollment) => {
        const classRow = classesById.get(enrollment.classId)
        if (!classRow) throw new Error(`Class ${enrollment.classId} not found`)

        const occurrence = occurrencesByKey.get(`${classRow.occurrenceId}:${classRow.occurrenceYear}`)
        if (!occurrence) {
          throw new Error(`Occurrence ${classRow.occurrenceId}:${classRow.occurrenceYear} not found`)
        }

        const courseUnit = courseUnitsById.get(occurrence.courseUnitId)
        if (!courseUnit) throw new Error(`Course unit ${occurrence.courseUnitId} not found`)

        return {
          occurrence: {
            id: occurrence.id,
            year: occurrence.year,
            semester: toCourseUnitSemester(occurrence.semester),
            url: occurrence.url,
            courseUnit: {
              id: courseUnit.id,
              acronym: courseUnit.acronym,
              name: courseUnit.name,
            },
          },
          class: {
            id: classRow.id,
            name: classRow.name,
            vacancies: classRow.vacancies,
            slots: (classSlotsByClassId.get(classRow.id) ?? []).map((slotId) => {
              const slot = slotsById.get(slotId)
              if (!slot) throw new Error(`Schedule slot ${slotId} not found`)

              return {
                id: slot.id,
                lessonType: slot.lessonType,
                dayOfWeek: slot.dayOfWeek,
                startMinute: slot.startMinute,
                durationMin: slot.durationMin,
                location: slot.location,
                professors: (slotProfessorsBySlotId.get(slot.id) ?? []).map((professor) => ({
                  id: professor.id,
                  acronym: professor.acronym,
                  name: professor.name,
                })),
              }
            }),
          },
        }
      })
    },

    async getSyncState(userId) {
      const user = await db.orm.public.User.where({ id: userId }).select('enrollmentsSyncedAt').first()
      if (!user) return null
      if (user.enrollmentsSyncedAt !== null) {
        return { initialized: true, syncedAt: user.enrollmentsSyncedAt.epochMilliseconds }
      }

      const enrollment = await db.orm.public.Enrollment.where({ userId }).select('classId').first()
      return { initialized: enrollment !== null, syncedAt: null }
    },

    async replaceForUser(userId, enrollments) {
      return db.transaction(async (tx): Promise<ReplaceEnrollmentsResult> => {
        // Serialize refreshes for the same student. Without the lock, two
        // delete+insert transactions can interleave under READ COMMITTED and
        // leave a class set that matches neither refresh. `forNoKeyUpdate`
        // still allows the `FOR KEY SHARE` check that Enrollment's user FK
        // takes, so it does not block other writes to the same user.
        const user = await tx.orm.public.User.where({ id: userId }).forNoKeyUpdate().select('id').first()
        if (!user) throw new Error(`User ${userId} not found`)

        const { classIds, missing } = await resolveClassIds(tx, enrollments)
        if (missing.length > 0) return { kind: 'missing-classes', missing }

        await tx.orm.public.Enrollment.where({ userId }).deleteAll()
        if (classIds.size > 0) {
          await tx.orm.public.Enrollment.createAll([...classIds].map((classId) => ({ userId, classId })))
        }
        // Even an empty replacement is an initialized, authoritative result:
        // stamping the marker keeps first-visit auto-sync from restoring rows
        // the student/refresh intentionally removed.
        await tx.orm.public.User.where({ id: userId }).update({ enrollmentsSyncedAt: Temporal.Now.instant() })

        return { kind: 'replaced', written: classIds.size }
      })
    },

    async refreshForUser(userId, enrollments, expectedSyncedAt) {
      return db.transaction(async (tx): Promise<RefreshEnrollmentsResult> => {
        // Same lock as `replaceForUser`. Admin decisions take it too, so none
        // can commit between the checks below and the write.
        const user = await tx.orm.public.User.where({ id: userId })
          .forNoKeyUpdate()
          .select('id', 'enrollmentsSyncedAt')
          .first()
        if (!user) throw new Error(`User ${userId} not found`)
        if ((user.enrollmentsSyncedAt?.epochMilliseconds ?? null) !== expectedSyncedAt) return { kind: 'skipped' }

        const { classIdsByOccurrence: fresh, missing } = await resolveClassIds(tx, enrollments)
        if (missing.length > 0) return { kind: 'missing-classes', missing }

        const local = new Map<string, Set<number>>()
        const rows = await tx.orm.public.Enrollment.where({ userId }).select('classId').all()
        if (rows.length > 0) {
          const classes = await tx.orm.public.Class.where((row) => row.id.in(rows.map(({ classId }) => classId)))
            .select('id', 'occurrenceId', 'occurrenceYear')
            .all()
          for (const row of classes) addToOccurrence(local, row, row.id)
        }

        const next = new Map(fresh)
        for (const key of await findOccurrencesAheadOfSigarra(tx, userId, local, fresh)) {
          const kept = local.get(key)
          if (kept) next.set(key, kept)
          else next.delete(key)
        }
        const classIds = [...next.values()].flatMap((ids) => [...ids])

        await tx.orm.public.Enrollment.where({ userId }).deleteAll()
        if (classIds.length > 0) {
          await tx.orm.public.Enrollment.createAll(classIds.map((classId) => ({ userId, classId })))
        }
        await tx.orm.public.User.where({ id: userId }).update({ enrollmentsSyncedAt: Temporal.Now.instant() })

        return { kind: 'replaced', written: classIds.length }
      })
    },

    async fillForUserIfEmpty(userId, enrollments) {
      return db.transaction(async (tx): Promise<FillEnrollmentsResult> => {
        // `forUpdate` conflicts with the `FOR KEY SHARE` lock an Enrollment
        // insert takes on its User row, so no enrollment write (admin accept,
        // manual refresh or another backfill) can interleave between the
        // emptiness check below and our insert. `forNoKeyUpdate` used by
        // replaceForUser also conflicts with it, so refreshes serialize here.
        const user = await tx.orm.public.User.where({ id: userId })
          .forUpdate()
          .select('id', 'enrollmentsSyncedAt')
          .first()
        if (!user) throw new Error(`User ${userId} not found`)
        if (user.enrollmentsSyncedAt !== null) return { kind: 'skipped' }

        const existing = await tx.orm.public.Enrollment.where({ userId }).select('classId').first()
        if (existing) return { kind: 'skipped' }

        const { classIds, missing } = await resolveClassIds(tx, enrollments)
        if (missing.length > 0) return { kind: 'missing-classes', missing }

        if (classIds.size > 0) {
          await tx.orm.public.Enrollment.createAll([...classIds].map((classId) => ({ userId, classId })))
        }
        await tx.orm.public.User.where({ id: userId }).update({ enrollmentsSyncedAt: Temporal.Now.instant() })

        return { kind: 'filled', written: classIds.size }
      })
    },
  }
}
