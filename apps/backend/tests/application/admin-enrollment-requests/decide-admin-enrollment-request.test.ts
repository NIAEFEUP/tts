import { describe, expect, it } from 'bun:test'

import {
  createAcceptAdminEnrollmentRequest,
  createRejectAdminEnrollmentRequest,
} from '@/application/use-cases/admin-enrollment-requests/decide-admin-enrollment-request'
import type { EnsureEnrollmentsResult } from '@/application/use-cases/schedule/ensure-enrollments'
import type {
  AdminEnrollmentDecisionTarget,
  AdminEnrollmentDecisionWrite,
  AdminEnrollmentRequest,
  AdminEnrollmentRequestDecision,
  AdminEnrollmentRequestRepository,
} from '@/domain/ports/admin-enrollment-request.repository'
import type {
  EnrollmentRequestOption,
  EnrollmentRequestOptionAdminState,
} from '@/domain/ports/enrollment-request.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'

const ADMIN_ID = 'admin-1'
const USER_ID = '202012345'
const IN_SCOPE = { occurrenceId: 100, occurrenceYear: 2026 }
const OUT_OF_SCOPE = { occurrenceId: 200, occurrenceYear: 2026 }

const option = (
  occurrence: { occurrenceId: number; occurrenceYear: number },
  adminState: EnrollmentRequestOptionAdminState = 'UNTREATED',
  enrolling = true,
): EnrollmentRequestOption => ({
  occurrence: {
    id: occurrence.occurrenceId,
    year: occurrence.occurrenceYear,
    semester: 1,
    courseUnit: { id: 42, acronym: 'BD', name: 'Bases de Dados' },
  },
  enrolling,
  adminState,
})

const requestWith = (options: EnrollmentRequestOption[]): AdminEnrollmentRequest => ({
  id: 'req-1',
  userId: USER_ID,
  status: 'PENDING',
  adminState: 'UNTREATED',
  createdAt: new Date('2026-02-01T00:00:00Z'),
  updatedAt: new Date('2026-02-01T00:00:00Z'),
  userName: 'Student',
  options,
})

const inScopeMissing: ScheduleEnrollment = {
  occurrenceId: IN_SCOPE.occurrenceId,
  occurrenceYear: IN_SCOPE.occurrenceYear,
  className: '1LEIC01',
}
const outOfScopeMissing: ScheduleEnrollment = {
  occurrenceId: OUT_OF_SCOPE.occurrenceId,
  occurrenceYear: OUT_OF_SCOPE.occurrenceYear,
  className: '2LEIC01',
}
const latest: ScheduleEnrollment[] = [inScopeMissing, outOfScopeMissing]

const fail = async (): Promise<never> => {
  throw new Error('repository method should not be called')
}

type DecisionDeps = {
  target: AdminEnrollmentDecisionTarget
  classIds?: number[]
  applyDecision?: (write: AdminEnrollmentDecisionWrite) => Promise<AdminEnrollmentRequestDecision>
  ensure?: () => Promise<EnsureEnrollmentsResult>
}

function createDeps({
  target,
  classIds = [10, 11],
  applyDecision = async (write) => ({
    kind: 'ok',
    request: { ...requestWith([]), id: write.requestId, status: 'ACCEPTED', adminState: 'TREATED' },
  }),
  ensure = async () => ({ kind: 'initialized' }),
}: DecisionDeps) {
  const calls: string[] = []
  const writes: AdminEnrollmentDecisionWrite[] = []

  const adminEnrollmentRequests: AdminEnrollmentRequestRepository = {
    findForAdmin: fail,
    findByIdForAdmin: fail,
    findScopeForAdmin: fail,
    resolveDecisionTarget: async () => {
      calls.push('resolve')
      return target
    },
    findClassIds: async () => {
      calls.push('findClassIds')
      return classIds
    },
    applyDecision: async (write) => {
      calls.push('applyDecision')
      writes.push(write)
      return applyDecision(write)
    },
  }
  const ensureEnrollments = async (userId: string) => {
    calls.push(`ensure:${userId}`)
    return ensure()
  }
  const deps = { adminEnrollmentRequests, ensureEnrollments }

  return {
    calls,
    writes,
    accept: createAcceptAdminEnrollmentRequest(deps),
    reject: createRejectAdminEnrollmentRequest(deps),
  }
}

describe('decide admin enrollment request use cases', () => {
  it('initializes the student schedule before accepting, then writes the class of the option', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE)]),
      scope: [IN_SCOPE],
    }
    const { accept, calls, writes } = createDeps({ target })

    const result = await accept(ADMIN_ID, 'req-1')

    expect(result.kind).toBe('ok')
    expect(calls).toEqual(['resolve', `ensure:${USER_ID}`, 'findClassIds', 'applyDecision'])
    expect(writes).toEqual([
      {
        adminUserId: ADMIN_ID,
        requestId: 'req-1',
        userId: USER_ID,
        options: [
          {
            occurrenceId: IN_SCOPE.occurrenceId,
            occurrenceYear: IN_SCOPE.occurrenceYear,
            decision: 'accept',
            addClassIds: [10],
            dropOccurrence: false,
          },
        ],
      },
    ])
  })

  it('does not sync or accept when the target cannot be resolved', async () => {
    const failures: AdminEnrollmentDecisionTarget[] = [
      { kind: 'not-found' },
      { kind: 'forbidden' },
      { kind: 'not-pending' },
    ]

    for (const target of failures) {
      const { accept, calls, writes } = createDeps({ target })

      expect(await accept(ADMIN_ID, 'req-1')).toEqual(target)
      expect(calls).toEqual(['resolve'])
      expect(writes).toEqual([])
    }
  })

  it('refuses to accept when the schedule sync fails and does not apply the decision', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE)]),
      scope: [IN_SCOPE],
    }
    const { accept, calls, writes } = createDeps({
      target,
      ensure: async () => ({ kind: 'failed', error: new Error('Sigarra is down') }),
    })

    expect(await accept(ADMIN_ID, 'req-1')).toEqual({
      kind: 'schedule-sync-failed',
      message: 'Sigarra is down',
    })
    expect(calls).toEqual(['resolve', `ensure:${USER_ID}`])
    expect(writes).toEqual([])
  })

  it('refuses to accept when a synced class is missing from the catalog and only reveals in-scope assignments', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE)]),
      scope: [IN_SCOPE],
    }
    const { accept, calls, writes } = createDeps({
      target,
      ensure: async () => ({ kind: 'missing-classes', missing: latest }),
    })

    expect(await accept(ADMIN_ID, 'req-1')).toEqual({
      kind: 'schedule-classes-not-found',
      missing: [inScopeMissing],
    })
    expect(calls).toEqual(['resolve', `ensure:${USER_ID}`])
    expect(writes).toEqual([])
  })

  it('hides missing classes outside a scoped admin scope and returns no details when none are authorized', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE)]),
      scope: [IN_SCOPE],
    }
    const { accept, calls, writes } = createDeps({
      target,
      ensure: async () => ({ kind: 'missing-classes', missing: [outOfScopeMissing] }),
    })

    expect(await accept(ADMIN_ID, 'req-1')).toEqual({
      kind: 'schedule-classes-not-found',
      missing: [],
    })
    expect(calls).toEqual(['resolve', `ensure:${USER_ID}`])
    expect(writes).toEqual([])
  })

  it('returns every missing class to a SUPERUSER', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE)]),
      scope: null,
    }
    const { accept } = createDeps({
      target,
      ensure: async () => ({ kind: 'missing-classes', missing: latest }),
    })

    expect(await accept(ADMIN_ID, 'req-1')).toEqual({
      kind: 'schedule-classes-not-found',
      missing: latest,
    })
  })

  it('rejects without syncing the schedule or touching classes', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE)]),
      scope: [IN_SCOPE],
    }
    const { reject, calls, writes } = createDeps({ target })

    await reject(ADMIN_ID, 'req-1')

    expect(calls).toEqual(['resolve', 'applyDecision'])
    expect(writes).toEqual([
      {
        adminUserId: ADMIN_ID,
        requestId: 'req-1',
        userId: USER_ID,
        options: [
          {
            occurrenceId: IN_SCOPE.occurrenceId,
            occurrenceYear: IN_SCOPE.occurrenceYear,
            decision: 'reject',
            addClassIds: [],
            dropOccurrence: false,
          },
        ],
      },
    ])
  })

  it('decides only the waiting options in the admin scope and leaves the rest untouched', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([
        option(IN_SCOPE),
        option(OUT_OF_SCOPE),
        option({ occurrenceId: 300, occurrenceYear: 2026 }, 'TREATED'),
      ]),
      scope: [IN_SCOPE],
    }
    const { accept, writes } = createDeps({ target })

    await accept(ADMIN_ID, 'req-1')

    expect(writes).toEqual([
      {
        adminUserId: ADMIN_ID,
        requestId: 'req-1',
        userId: USER_ID,
        options: [
          {
            occurrenceId: IN_SCOPE.occurrenceId,
            occurrenceYear: IN_SCOPE.occurrenceYear,
            decision: 'accept',
            addClassIds: [10],
            dropOccurrence: false,
          },
        ],
      },
    ])
  })

  it('lets a SUPERUSER decide options outside any configured scope', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(OUT_OF_SCOPE)]),
      scope: null,
    }
    const { accept, writes } = createDeps({ target })

    await accept(ADMIN_ID, 'req-1')

    expect(writes[0]?.options).toMatchObject([{ occurrenceId: OUT_OF_SCOPE.occurrenceId }])
  })

  it('answers not-pending when no waiting option is left in the admin scope', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(OUT_OF_SCOPE)]),
      scope: [IN_SCOPE],
    }
    const { accept, calls, writes } = createDeps({ target })

    expect(await accept(ADMIN_ID, 'req-1')).toEqual({ kind: 'not-pending' })
    expect(calls).toEqual(['resolve'])
    expect(writes).toEqual([])
  })

  it('refuses to accept when an enrolling option has no classes, changing nothing', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE)]),
      scope: [IN_SCOPE],
    }
    const { accept, calls, writes } = createDeps({ target, classIds: [] })

    expect(await accept(ADMIN_ID, 'req-1')).toEqual({ kind: 'occurrence-has-no-classes' })
    expect(calls).not.toContain('applyDecision')
    expect(writes).toEqual([])
  })

  it('plans a drop by occurrence so the repository removes every class inside the transaction', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE, 'UNTREATED', false)]),
      scope: [IN_SCOPE],
    }
    const { accept, calls, writes } = createDeps({ target })

    await accept(ADMIN_ID, 'req-1')

    expect(calls).toEqual(['resolve', `ensure:${USER_ID}`, 'applyDecision'])
    expect(writes[0]?.options).toEqual([
      {
        occurrenceId: IN_SCOPE.occurrenceId,
        occurrenceYear: IN_SCOPE.occurrenceYear,
        decision: 'accept',
        addClassIds: [],
        dropOccurrence: true,
      },
    ])
  })

  it('passes the target class even when the student may already hold one, leaving the check to applyDecision', async () => {
    const target: AdminEnrollmentDecisionTarget = {
      kind: 'ok',
      userId: USER_ID,
      request: requestWith([option(IN_SCOPE)]),
      scope: [IN_SCOPE],
    }
    const { accept, writes } = createDeps({ target })

    await accept(ADMIN_ID, 'req-1')

    expect(writes[0]?.options).toEqual([
      {
        occurrenceId: IN_SCOPE.occurrenceId,
        occurrenceYear: IN_SCOPE.occurrenceYear,
        decision: 'accept',
        addClassIds: [10],
        dropOccurrence: false,
      },
    ])
  })
})
