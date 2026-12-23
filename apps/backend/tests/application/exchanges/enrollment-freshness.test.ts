import { describe, expect, it } from 'bun:test'

import { createVerifyFreshEnrollments } from '@/application/use-cases/exchange/enrollment-freshness'
import type { ClassRepository, ClassWithSlots } from '@/domain/ports/class.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'

const STUDENT_A = 'up202000001'
const STUDENT_B = 'up202000002'

const OCCURRENCE = { occurrenceId: 587177, occurrenceYear: 2025 }
const OTHER_OCCURRENCE = { occurrenceId: 587179, occurrenceYear: 2025 }

const CLASS_A: ClassWithSlots = {
  id: 501,
  ...OCCURRENCE,
  name: '2LEIC01',
  vacancies: null,
  filteredTeachers: [],
  slots: [],
}
const CLASS_B: ClassWithSlots = {
  id: 504,
  ...OCCURRENCE,
  name: '2LEIC04',
  vacancies: null,
  filteredTeachers: [],
  slots: [],
}
const OTHER_CLASS: ClassWithSlots = {
  id: 601,
  ...OTHER_OCCURRENCE,
  name: '2LEIC01',
  vacancies: null,
  filteredTeachers: [],
  slots: [],
}

const CLASSES = [CLASS_A, CLASS_B, OTHER_CLASS]

const assignmentOf = (classRow: ClassWithSlots): ScheduleEnrollment => ({
  occurrenceId: classRow.occurrenceId,
  occurrenceYear: classRow.occurrenceYear,
  className: classRow.name,
})

const fail = async (): Promise<never> => {
  throw new Error('dependency should not be called')
}

function createDeps({
  fetchEnrollments = async () => [],
  classRows = CLASSES,
}: {
  fetchEnrollments?: ScheduleSync['fetchEnrollments']
  classRows?: ClassWithSlots[]
} = {}) {
  const sync: ScheduleSync = { fetchEnrollments }
  const classes: Pick<ClassRepository, 'findByOccurrence'> = {
    findByOccurrence: async (occurrenceId, occurrenceYear) =>
      classRows.filter(
        (classRow) => classRow.occurrenceId === occurrenceId && classRow.occurrenceYear === occurrenceYear,
      ),
  }

  return { verifyFreshEnrollments: createVerifyFreshEnrollments({ sync, classes }) }
}

describe('verify fresh enrollments use case', () => {
  it('accepts a participant whose fresh Sigarra assignments include the expected class', async () => {
    const { verifyFreshEnrollments } = createDeps({
      fetchEnrollments: async () => [assignmentOf(CLASS_A), assignmentOf(CLASS_B)],
    })

    const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

    expect(result).toEqual({ kind: 'ok' })
  })

  it('reads Sigarra once per participant and merges repeated checks', async () => {
    const fetched: string[] = []
    const { verifyFreshEnrollments } = createDeps({
      fetchEnrollments: async (userId) => {
        fetched.push(userId)
        if (userId === STUDENT_A) return [assignmentOf(CLASS_A), assignmentOf(CLASS_B)]
        return [assignmentOf(CLASS_B)]
      },
    })

    const result = await verifyFreshEnrollments([
      { userId: STUDENT_A, classIds: [CLASS_A.id] },
      { userId: STUDENT_B, classIds: [CLASS_B.id] },
      { userId: STUDENT_A, classIds: [CLASS_B.id] },
    ])

    expect(result).toEqual({ kind: 'ok' })
    expect(fetched).toEqual([STUDENT_A, STUDENT_B])
  })

  it('rejects a participant who no longer holds an expected class', async () => {
    const { verifyFreshEnrollments } = createDeps({
      fetchEnrollments: async () => [assignmentOf(CLASS_B)],
    })

    const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

    expect(result).toEqual({
      kind: 'exchange-enrollment-stale',
      userId: STUDENT_A,
      classId: CLASS_A.id,
      stale: [{ userId: STUDENT_A, classId: CLASS_A.id }],
    })
  })

  it('reports every stale class for a participant with multiple moves', async () => {
    const { verifyFreshEnrollments } = createDeps({
      fetchEnrollments: async () => [],
    })

    const result = await verifyFreshEnrollments([
      { userId: STUDENT_A, classIds: [CLASS_A.id, CLASS_B.id] },
      { userId: STUDENT_B, classIds: [CLASS_A.id] },
    ])

    expect(result).toEqual({
      kind: 'exchange-enrollment-stale',
      userId: STUDENT_A,
      classId: CLASS_A.id,
      stale: [
        { userId: STUDENT_A, classId: CLASS_A.id },
        { userId: STUDENT_A, classId: CLASS_B.id },
        { userId: STUDENT_B, classId: CLASS_A.id },
      ],
    })
  })

  it('matches classes by occurrence id, year and name, not name alone', async () => {
    const { verifyFreshEnrollments } = createDeps({
      // Same class name as CLASS_A, but in another occurrence.
      fetchEnrollments: async () => [assignmentOf(OTHER_CLASS)],
    })

    const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

    expect(result).toEqual({
      kind: 'exchange-enrollment-stale',
      userId: STUDENT_A,
      classId: CLASS_A.id,
      stale: [{ userId: STUDENT_A, classId: CLASS_A.id }],
    })
  })

  it('fails closed when Sigarra returns a class missing from the local catalog', async () => {
    const unknown: ScheduleEnrollment = {
      occurrenceId: 999999,
      occurrenceYear: 2025,
      className: '2LEIC99',
    }
    const { verifyFreshEnrollments } = createDeps({
      fetchEnrollments: async () => [assignmentOf(CLASS_A), unknown],
    })

    const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

    expect(result).toEqual({
      kind: 'schedule-classes-not-found',
      userId: STUDENT_A,
      missing: [unknown],
    })
  })

  it('treats unusable assignment identifiers as Sigarra unavailable, not missing catalog classes', async () => {
    for (const unusable of [
      { occurrenceId: 0, occurrenceYear: 2025, className: '2LEIC01' },
      { occurrenceId: 587177, occurrenceYear: 0, className: '2LEIC01' },
      { occurrenceId: 587177, occurrenceYear: 2025, className: '   ' },
    ]) {
      let classLookups = 0
      const sync: ScheduleSync = { fetchEnrollments: async () => [unusable] }
      const classes: Pick<ClassRepository, 'findByOccurrence'> = {
        findByOccurrence: async () => {
          classLookups++
          return CLASSES.filter(
            (classRow) =>
              classRow.occurrenceId === unusable.occurrenceId && classRow.occurrenceYear === unusable.occurrenceYear,
          )
        },
      }
      const verifyFreshEnrollments = createVerifyFreshEnrollments({ sync, classes })

      expect(await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])).toEqual({
        kind: 'sigarra-unavailable',
        userId: STUDENT_A,
      })
      expect(classLookups).toBe(0)
    }
  })

  it('fails closed when Sigarra is unavailable', async () => {
    const { verifyFreshEnrollments } = createDeps({
      fetchEnrollments: async () => {
        throw new Error('Sigarra is down')
      },
    })

    const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

    expect(result).toEqual({ kind: 'sigarra-unavailable', userId: STUDENT_A })
  })

  it('does nothing when there are no classes to check', async () => {
    const { verifyFreshEnrollments } = createDeps({ fetchEnrollments: fail })

    expect(await verifyFreshEnrollments([])).toEqual({ kind: 'ok' })
    expect(await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [] }])).toEqual({ kind: 'ok' })
  })
})
