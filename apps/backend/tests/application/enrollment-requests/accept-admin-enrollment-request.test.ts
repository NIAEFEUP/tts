import { describe, expect, it } from 'bun:test'

import { createAcceptAdminEnrollmentRequest } from '@/application/use-cases/enrollment-requests/accept-admin-enrollment-request'
import type {
  AdminEnrollmentAcceptanceTarget,
  AdminEnrollmentRequestDecision,
} from '@/domain/ports/admin-enrollment-request.repository'
import type { EnrollmentRequest } from '@/domain/ports/enrollment-request.repository'

const request: EnrollmentRequest = {
  id: 'req-1',
  userId: '202012345',
  status: 'PENDING',
  adminState: 'UNTREATED',
  createdAt: new Date('2026-02-01T00:00:00Z'),
  updatedAt: new Date('2026-02-01T00:00:00Z'),
  options: [],
}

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
        },
      })

      expect(await accept('admin-1', 'req-1')).toMatchObject({ kind: failure.kind })
    }

    expect(calls).toEqual(['resolve:not-found', 'resolve:forbidden', 'resolve:not-pending'])
  })
})
