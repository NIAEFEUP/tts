import { describe, expect, it } from 'bun:test'

import { createAcceptAdminEnrollmentRequest } from '@/application/use-cases/enrollment-requests/accept-admin-enrollment-request'
import type { EnsureEnrollmentsResult } from '@/application/use-cases/schedule/ensure-enrollments'
import type {
  AdminEnrollmentAcceptanceTarget,
  AdminEnrollmentRequestDecision,
} from '@/domain/ports/admin-enrollment-request.repository'
import type { EnrollmentRequest } from '@/domain/ports/enrollment-request.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'

const request: EnrollmentRequest = {
  id: 'req-1',
  userId: '202012345',
  status: 'PENDING',
  adminState: 'UNTREATED',
  createdAt: new Date('2026-02-01T00:00:00Z'),
  updatedAt: new Date('2026-02-01T00:00:00Z'),
  options: [],
}

const latest: ScheduleEnrollment[] = [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]

describe('accept admin enrollment request use case', () => {
  it('initializes the student schedule before applying the acceptance', async () => {
    const calls: string[] = []
    const accept = createAcceptAdminEnrollmentRequest({
      adminEnrollmentRequests: {
        resolveAcceptanceTarget: async () => {
          calls.push('resolve')
          return { kind: 'ok', userId: '202012345' }
        },
        acceptForAdmin: async () => {
          calls.push('accept')
          return {
            kind: 'ok',
            request: { ...request, status: 'ACCEPTED', adminState: 'TREATED', userName: 'Student' },
          }
        },
      },
      ensureEnrollments: async (userId) => {
        calls.push(`ensure:${userId}`)
        return { kind: 'initialized' }
      },
    })

    const result = await accept('admin-1', 'req-1')

    expect(result.kind).toBe('ok')
    expect(calls).toEqual(['resolve', 'ensure:202012345', 'accept'])
  })

  it('does not sync or accept when the target cannot be resolved', async () => {
    const calls: string[] = []
    const failures: AdminEnrollmentAcceptanceTarget[] = [
      { kind: 'not-found' },
      { kind: 'forbidden' },
      { kind: 'not-pending' },
    ]

    for (const failure of failures) {
      const accept = createAcceptAdminEnrollmentRequest({
        adminEnrollmentRequests: {
          resolveAcceptanceTarget: async () => {
            calls.push(`resolve:${failure.kind}`)
            return failure
          },
          acceptForAdmin: async (): Promise<AdminEnrollmentRequestDecision> => {
            calls.push('accept')
            return { kind: 'ok', request: { ...request, userName: 'Student' } }
          },
        },
        ensureEnrollments: async (userId) => {
          calls.push(`ensure:${userId}`)
          return { kind: 'initialized' }
        },
      })

      expect(await accept('admin-1', 'req-1')).toMatchObject({ kind: failure.kind })
    }

    expect(calls).toEqual(['resolve:not-found', 'resolve:forbidden', 'resolve:not-pending'])
  })

  it('refuses to accept when the schedule sync fails and does not call accept', async () => {
    const calls: string[] = []
    const accept = createAcceptAdminEnrollmentRequest({
      adminEnrollmentRequests: {
        resolveAcceptanceTarget: async () => ({ kind: 'ok' as const, userId: '202012345' }),
        acceptForAdmin: async (): Promise<AdminEnrollmentRequestDecision> => {
          calls.push('accept')
          return { kind: 'ok', request: { ...request, userName: 'Student' } }
        },
      },
      ensureEnrollments: async (): Promise<EnsureEnrollmentsResult> => ({
        kind: 'failed',
        error: new Error('Sigarra is down'),
      }),
    })

    expect(await accept('admin-1', 'req-1')).toEqual({
      kind: 'schedule-sync-failed',
      message: 'Sigarra is down',
    })
    expect(calls).toEqual([])
  })

  it('refuses to accept when a synced class is missing from the catalog and does not call accept', async () => {
    const calls: string[] = []
    const accept = createAcceptAdminEnrollmentRequest({
      adminEnrollmentRequests: {
        resolveAcceptanceTarget: async () => ({ kind: 'ok' as const, userId: '202012345' }),
        acceptForAdmin: async (): Promise<AdminEnrollmentRequestDecision> => {
          calls.push('accept')
          return { kind: 'ok', request: { ...request, userName: 'Student' } }
        },
      },
      ensureEnrollments: async (): Promise<EnsureEnrollmentsResult> => ({
        kind: 'missing-classes',
        missing: latest,
      }),
    })

    expect(await accept('admin-1', 'req-1')).toEqual({
      kind: 'schedule-classes-not-found',
      missing: latest,
    })
    expect(calls).toEqual([])
  })
})
