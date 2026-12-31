import { describe, expect, it } from 'bun:test'

import { createVerifyFreshEnrollments } from '@/application/use-cases/exchange/enrollment-freshness'
import type { ClassRepository, ClassWithSlots } from '@/domain/ports/class.repository'
import type {
  EnrollmentRepository,
  EnrollmentSyncState,
  RefreshEnrollmentsResult,
} from '@/domain/ports/enrollment.repository'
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
  localClassIds = {},
  syncStates = {},
  getSyncState,
  findClassIdsByUserId,
  refreshForUser = async (_userId, enrollments) => ({ kind: 'replaced' as const, written: enrollments.length }),
  log = { warn: () => {} },
}: {
  fetchEnrollments?: ScheduleSync['fetchEnrollments']
  classRows?: ClassWithSlots[]
  localClassIds?: Record<string, number[]>
  syncStates?: Record<string, EnrollmentSyncState | null>
  getSyncState?: EnrollmentRepository['getSyncState']
  findClassIdsByUserId?: EnrollmentRepository['findClassIdsByUserId']
  refreshForUser?: EnrollmentRepository['refreshForUser']
  log?: Pick<Console, 'warn'>
} = {}) {
  const sync: ScheduleSync = { fetchEnrollments }
  const classes: Pick<ClassRepository, 'findByOccurrence'> = {
    findByOccurrence: async (occurrenceId, occurrenceYear) =>
      classRows.filter(
        (classRow) => classRow.occurrenceId === occurrenceId && classRow.occurrenceYear === occurrenceYear,
      ),
  }
  const replacements: Array<{
    userId: string
    enrollments: ScheduleEnrollment[]
    expectedSyncedAt: number | null
  }> = []
  const enrollments: Pick<EnrollmentRepository, 'findClassIdsByUserId' | 'getSyncState' | 'refreshForUser'> = {
    findClassIdsByUserId: findClassIdsByUserId ?? (async (userId) => localClassIds[userId] ?? []),
    getSyncState:
      getSyncState ??
      (async (userId) => (userId in syncStates ? syncStates[userId]! : { initialized: true, syncedAt: 1000 })),
    refreshForUser: async (userId, fresh, expectedSyncedAt) => {
      replacements.push({ userId, enrollments: fresh, expectedSyncedAt })
      return refreshForUser(userId, fresh, expectedSyncedAt)
    },
  }

  return {
    verifyFreshEnrollments: createVerifyFreshEnrollments({ sync, classes, enrollments, log }),
    replacements,
  }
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
      let cacheCalls = 0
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
      const enrollments: Pick<EnrollmentRepository, 'findClassIdsByUserId' | 'getSyncState' | 'refreshForUser'> = {
        findClassIdsByUserId: async () => {
          cacheCalls++
          return []
        },
        getSyncState: async () => {
          cacheCalls++
          return { initialized: true, syncedAt: 1000 }
        },
        refreshForUser: async () => {
          cacheCalls++
          return { kind: 'replaced', written: 0 }
        },
      }
      const verifyFreshEnrollments = createVerifyFreshEnrollments({ sync, classes, enrollments })

      expect(await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])).toEqual({
        kind: 'sigarra-unavailable',
        userId: STUDENT_A,
      })
      expect(classLookups).toBe(0)
      expect(cacheCalls).toBe(1) // only getSyncState, read before fetch
    }
  })

  it('fails closed when Sigarra is unavailable', async () => {
    const { verifyFreshEnrollments, replacements } = createDeps({
      fetchEnrollments: async () => {
        throw new Error('Sigarra is down')
      },
    })

    const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

    expect(result).toEqual({ kind: 'sigarra-unavailable', userId: STUDENT_A })
    expect(replacements).toEqual([])
  })

  it('does nothing when there are no classes to check', async () => {
    const { verifyFreshEnrollments, replacements } = createDeps({ fetchEnrollments: fail })

    expect(await verifyFreshEnrollments([])).toEqual({ kind: 'ok' })
    expect(await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [] }])).toEqual({ kind: 'ok' })
    expect(replacements).toEqual([])
  })

  describe('regression #1170', () => {
    it('repairs stale local enrollments using the marker captured before fetching', async () => {
      const events: string[] = []
      const { verifyFreshEnrollments, replacements } = createDeps({
        fetchEnrollments: async () => {
          events.push('fetch')
          return [assignmentOf(CLASS_A), assignmentOf(CLASS_B)]
        },
        getSyncState: async () => {
          events.push('state')
          return { initialized: true, syncedAt: 4242 }
        },
        localClassIds: { [STUDENT_A]: [CLASS_A.id] },
      })

      const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

      expect(result).toEqual({ kind: 'ok' })
      expect(events).toEqual(['state', 'fetch'])
      expect(replacements).toEqual([
        {
          userId: STUDENT_A,
          enrollments: [assignmentOf(CLASS_A), assignmentOf(CLASS_B)],
          expectedSyncedAt: 4242,
        },
      ])
    })

    it('repairs stale local enrollments even when the expected class is missing', async () => {
      const { verifyFreshEnrollments, replacements } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_B)],
        localClassIds: { [STUDENT_A]: [CLASS_A.id, CLASS_B.id] },
      })

      const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

      expect(result).toEqual({
        kind: 'exchange-enrollment-stale',
        userId: STUDENT_A,
        classId: CLASS_A.id,
        stale: [{ userId: STUDENT_A, classId: CLASS_A.id }],
      })
      expect(replacements).toEqual([
        { userId: STUDENT_A, enrollments: [assignmentOf(CLASS_B)], expectedSyncedAt: 1000 },
      ])
    })

    it('leaves matching local enrollments untouched', async () => {
      const { verifyFreshEnrollments, replacements } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A)],
        localClassIds: { [STUDENT_A]: [CLASS_A.id] },
      })

      const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

      expect(result).toEqual({ kind: 'ok' })
      expect(replacements).toEqual([])
    })

    it('does not repair when Sigarra returned a class missing from the catalog', async () => {
      const unknown: ScheduleEnrollment = { occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }
      const { verifyFreshEnrollments, replacements } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A), unknown],
        localClassIds: { [STUDENT_A]: [CLASS_A.id] },
      })

      const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

      expect(result.kind).toBe('schedule-classes-not-found')
      expect(replacements).toEqual([])
    })

    it('repairs a dangling local class id that hydration would fail to load', async () => {
      const { verifyFreshEnrollments, replacements } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A)],
        localClassIds: { [STUDENT_A]: [999999] },
      })

      const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

      expect(result).toEqual({ kind: 'ok' })
      expect(replacements).toEqual([
        { userId: STUDENT_A, enrollments: [assignmentOf(CLASS_A)], expectedSyncedAt: 1000 },
      ])
    })

    it('warns without failing when the cache repair reports missing classes', async () => {
      const warnings: unknown[][] = []
      const { verifyFreshEnrollments } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A)],
        localClassIds: { [STUDENT_A]: [] },
        refreshForUser: async () => ({ kind: 'missing-classes', missing: [assignmentOf(CLASS_A)] }),
        log: {
          warn: (...args: unknown[]) => {
            warnings.push(args)
          },
        },
      })

      const result = await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])

      expect(result).toEqual({ kind: 'ok' })
      expect(warnings).toHaveLength(1)
    })

    it('accepts a skipped conditional repair without warning', async () => {
      const warnings: unknown[][] = []
      const { verifyFreshEnrollments, replacements } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A)],
        localClassIds: { [STUDENT_A]: [] },
        refreshForUser: async (): Promise<RefreshEnrollmentsResult> => ({ kind: 'skipped' }),
        log: {
          warn: (...args: unknown[]) => {
            warnings.push(args)
          },
        },
      })

      expect(await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])).toEqual({ kind: 'ok' })
      expect(replacements).toHaveLength(1)
      expect(warnings).toEqual([])
    })

    it('does not fail the check when reading state or repairing fails', async () => {
      const warnings: unknown[][] = []
      const { verifyFreshEnrollments } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A), assignmentOf(CLASS_B)],
        localClassIds: { [STUDENT_A]: [CLASS_A.id] },
        refreshForUser: async () => {
          throw new Error('database is busy')
        },
        log: {
          warn: (...args: unknown[]) => {
            warnings.push(args)
          },
        },
      })

      expect(await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])).toEqual({ kind: 'ok' })
      expect(warnings).toHaveLength(1)

      const readFailures: unknown[][] = []
      const { verifyFreshEnrollments: failingRead, replacements } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A)],
        findClassIdsByUserId: async () => {
          throw new Error('database is busy')
        },
        log: {
          warn: (...args: unknown[]) => {
            readFailures.push(args)
          },
        },
      })

      expect(await failingRead([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])).toEqual({ kind: 'ok' })
      expect(replacements).toEqual([])
      expect(readFailures).toHaveLength(1)

      const stateFailures: unknown[][] = []
      const { verifyFreshEnrollments: failingState, replacements: stateReplacements } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A)],
        getSyncState: async () => {
          throw new Error('database is busy')
        },
        log: {
          warn: (...args: unknown[]) => {
            stateFailures.push(args)
          },
        },
      })

      expect(await failingState([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])).toEqual({ kind: 'ok' })
      expect(stateReplacements).toEqual([])
      expect(stateFailures).toHaveLength(1)
    })

    it('skips repair when the user has no sync state', async () => {
      const { verifyFreshEnrollments, replacements } = createDeps({
        fetchEnrollments: async () => [assignmentOf(CLASS_A)],
        localClassIds: { [STUDENT_A]: [] },
        syncStates: { [STUDENT_A]: null },
      })

      expect(await verifyFreshEnrollments([{ userId: STUDENT_A, classIds: [CLASS_A.id] }])).toEqual({ kind: 'ok' })
      expect(replacements).toEqual([])
    })
  })
})
