import { describe, expect, it } from 'bun:test'

import { createCreateEnrollmentRequest } from '@/application/use-cases/enrollment-requests/create-enrollment-request'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { EnrollmentRequest, EnrollmentRequestRepository } from '@/domain/ports/enrollment-request.repository'
import type { ExchangePeriod, ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { OccurrenceRepository, OccurrenceWithUnit } from '@/domain/ports/occurrence.repository'

const USER_ID = 'up202012345'
const OCCURRENCE: OccurrenceWithUnit = {
  id: 587177,
  courseUnitId: 42,
  courseId: 22841,
  year: 2025,
  semester: 1,
  ects: 6,
  url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=587177',
  hash: 'hash-bd-2025',
  acronym: 'BD',
  name: 'Bases de Dados',
  courseUnitYear: 2,
}

const OPEN_PERIOD: ExchangePeriod = {
  id: 'period-open',
  occurrenceId: OCCURRENCE.id,
  occurrenceYear: OCCURRENCE.year,
  startsAt: new Date('2000-01-01T00:00:00.000Z'),
  endsAt: new Date('2100-01-01T00:00:00.000Z'),
}

const CLOSED_PERIOD: ExchangePeriod = {
  id: 'period-closed',
  occurrenceId: OCCURRENCE.id,
  occurrenceYear: OCCURRENCE.year,
  startsAt: new Date('1990-01-01T00:00:00.000Z'),
  endsAt: new Date('1991-01-01T00:00:00.000Z'),
}

const REQUEST: EnrollmentRequest = {
  id: 'req-1',
  userId: USER_ID,
  status: 'PENDING',
  adminState: 'UNTREATED',
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  updatedAt: new Date('2026-12-01T10:00:00.000Z'),
  options: [
    {
      occurrence: {
        id: OCCURRENCE.id,
        year: OCCURRENCE.year,
        semester: 1,
        courseUnit: { id: 42, acronym: 'BD', name: 'Bases de Dados' },
      },
      enrolling: true,
      adminState: 'UNTREATED',
    },
  ],
}

const fail = async (): Promise<never> => {
  throw new Error('repository should not be called')
}

function createDeps({
  occurrence = OCCURRENCE,
  periods = [OPEN_PERIOD],
  enrolledInOccurrence = false,
  failReads = false,
  create = async () => ({ kind: 'created' as const, request: REQUEST }),
}: {
  occurrence?: OccurrenceWithUnit | null
  periods?: ExchangePeriod[]
  enrolledInOccurrence?: boolean
  /** Make every read throw, proving a branch short-circuits before any lookup. */
  failReads?: boolean
  create?: EnrollmentRequestRepository['create']
} = {}) {
  const writes: Array<Parameters<EnrollmentRequestRepository['create']>[0]> = []

  const enrollmentRequests: EnrollmentRequestRepository = {
    findByUserId: fail,
    findById: fail,
    create: async (input) => {
      writes.push(input)
      return create(input)
    },
    withdraw: fail,
    cancelOption: fail,
  }

  const enrollments: EnrollmentRepository = {
    findByUserId: fail,
    sharesOccurrence: fail,
    isEnrolledInOccurrence: failReads ? fail : async () => enrolledInOccurrence,
    isEnrolledInClass: fail,
    findClassIdsByUserId: fail,
    replaceForUser: fail,
    getSyncState: fail,
    refreshForUser: fail,
    fillForUserIfEmpty: fail,
  }

  const occurrences: OccurrenceRepository = {
    findByCourseUnit: fail,
    findByCourse: fail,
    findById: failReads ? fail : async () => occurrence,
    findHashesByIds: fail,
    countForTerm: fail,
  }

  const periodRepository: ExchangePeriodsRepository = {
    findById: fail,
    findByOccurrence: failReads ? fail : async () => periods,
    findByCourse: fail,
    create: fail,
    update: fail,
    delete: fail,
    createForCourse: fail,
  }

  return {
    writes,
    createEnrollmentRequest: createCreateEnrollmentRequest({
      enrollmentRequests,
      enrollments,
      occurrences,
      periods: periodRepository,
    }),
  }
}

describe('create enrollment request use case', () => {
  it('rejects an empty options array without touching any repository', async () => {
    const { createEnrollmentRequest } = createDeps({ failReads: true, create: fail })

    expect(await createEnrollmentRequest(USER_ID, [])).toEqual({ kind: 'empty-options' })
  })

  it('rejects the same occurrence twice in one payload without touching any repository', async () => {
    const { createEnrollmentRequest } = createDeps({ failReads: true, create: fail })

    const result = await createEnrollmentRequest(USER_ID, [
      { occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: true },
      { occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: false },
    ])

    expect(result).toEqual({
      kind: 'duplicate-option',
      occurrenceId: OCCURRENCE.id,
      occurrenceYear: OCCURRENCE.year,
    })
  })

  it('rejects an option whose occurrence does not exist', async () => {
    const { createEnrollmentRequest, writes } = createDeps({ occurrence: null })

    const result = await createEnrollmentRequest(USER_ID, [
      { occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: true },
    ])

    expect(result).toEqual({
      kind: 'occurrence-not-found',
      occurrenceId: OCCURRENCE.id,
      occurrenceYear: OCCURRENCE.year,
    })
    expect(writes).toEqual([])
  })

  it('rejects an option whose exchange period is closed', async () => {
    const { createEnrollmentRequest, writes } = createDeps({ periods: [CLOSED_PERIOD] })

    const result = await createEnrollmentRequest(USER_ID, [
      { occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: true },
    ])

    expect(result).toEqual({
      kind: 'exchange-period-closed',
      occurrenceId: OCCURRENCE.id,
      occurrenceYear: OCCURRENCE.year,
    })
    expect(writes).toEqual([])
  })

  it('rejects an enroll option the student already holds', async () => {
    const { createEnrollmentRequest, writes } = createDeps({ enrolledInOccurrence: true })

    const result = await createEnrollmentRequest(USER_ID, [
      { occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: true },
    ])

    expect(result).toEqual({
      kind: 'already-enrolled',
      occurrenceId: OCCURRENCE.id,
      occurrenceYear: OCCURRENCE.year,
    })
    expect(writes).toEqual([])
  })

  it('accepts a drop option even when the student is already enrolled', async () => {
    const { createEnrollmentRequest, writes } = createDeps({ enrolledInOccurrence: true })

    expect(
      await createEnrollmentRequest(USER_ID, [
        { occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: false },
      ]),
    ).toEqual({ kind: 'ok', request: REQUEST })
    expect(writes).toEqual([
      {
        userId: USER_ID,
        options: [{ occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: false }],
      },
    ])
  })

  it('creates the request and returns it when every rule passes', async () => {
    const { createEnrollmentRequest, writes } = createDeps()

    const result = await createEnrollmentRequest(USER_ID, [
      { occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: true },
    ])

    expect(result).toEqual({ kind: 'ok', request: REQUEST })
    expect(writes).toEqual([
      {
        userId: USER_ID,
        options: [{ occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: true }],
      },
    ])
  })

  it('maps a duplicate found by the repository write to duplicate-request', async () => {
    const { createEnrollmentRequest } = createDeps({
      // Simulates a concurrent submission that committed between the
      // pre-write validations and the transaction's duplicate check.
      create: async () => ({
        kind: 'duplicate',
        occurrenceId: OCCURRENCE.id,
        occurrenceYear: OCCURRENCE.year,
      }),
    })

    const result = await createEnrollmentRequest(USER_ID, [
      { occurrenceId: OCCURRENCE.id, occurrenceYear: OCCURRENCE.year, enrolling: false },
    ])

    expect(result).toEqual({
      kind: 'duplicate-request',
      occurrenceId: OCCURRENCE.id,
      occurrenceYear: OCCURRENCE.year,
    })
  })
})
