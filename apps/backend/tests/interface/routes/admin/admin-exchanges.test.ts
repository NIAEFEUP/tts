import { describe, expect, it } from 'bun:test'

import type { AdminExchangeDecision, AdminUrgentAssignmentTarget } from '@/domain/ports/admin-exchange.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'

import { ADMIN } from '../support/auth-test-utils'
import {
  FORBIDDEN_BODY,
  VALIDATION_ERROR_BODY,
  registerAdminGuard,
  registerCatalogAuthGuard,
} from '../support/catalog-test-utils'
import {
  ADMIN_EXCHANGE_STATISTICS,
  ADMIN_MARKETPLACE_PAGE,
  CLAIMER,
  FROM_CLASS_ID,
  FROM_CLASS_NAME,
  TO_CLASS_ID,
  buildClaimedOffer,
  buildOffer,
  createAdminExchangesApp,
} from '../support/exchange-test-utils'

const LIST = '/v1/admin/exchanges'
const STATISTICS = `${LIST}/statistics`
const MARKETPLACE = '/v1/admin/exchanges/marketplace'

const decisionPath = (action: 'accept' | 'reject' | 'awaiting-information', id: string) =>
  `${LIST}/${id}/${action}?cycleId=cycle-reviewed`
const assignPath = (id: string) => `${LIST}/${id}/assign`

const errorCode = (body: unknown) => (body as { code: string }).code
const firstRequest = (body: unknown) => (body as { requests: Array<Record<string, unknown>> }).requests[0]!
const firstOffer = (body: unknown) => (body as { offers: Array<Record<string, unknown>> }).offers[0]!

const GUARDED_PATHS = [
  LIST,
  STATISTICS,
  MARKETPLACE,
  { method: 'POST' as const, path: decisionPath('accept', 'offer-auth'), body: {} },
  { method: 'POST' as const, path: decisionPath('reject', 'offer-auth'), body: {} },
  {
    method: 'POST' as const,
    path: decisionPath('awaiting-information', 'offer-auth'),
    body: {},
  },
  { method: 'POST' as const, path: assignPath('offer-auth'), body: { studentId: CLAIMER.id } },
]

describe('admin exchanges routes', () => {
  registerCatalogAuthGuard(createAdminExchangesApp().app, GUARDED_PATHS)
  registerAdminGuard(createAdminExchangesApp({ role: 'USER' }).app, GUARDED_PATHS)

  it('answers 403 to a signed-in non-admin before request validation', async () => {
    const requester = createAdminExchangesApp({ role: 'USER' })

    expect((await requester.get(`${LIST}?page=0`)).status).toBe(403)
    expect((await requester.post(assignPath('offer-auth'), { body: {} })).status).toBe(403)
  })

  describe('GET list and statistics', () => {
    it('forwards every admin filter and serializes dates', async () => {
      const { calls, get } = createAdminExchangesApp()

      const { status, body } = await get(
        `${LIST}?type=URGENT&status=MATCHED&adminState=AWAITING_INFORMATION&activeCourse=22841` +
          '&activeCurricularYear=2&activeStates=untreated,AWAITING_INFORMATION&page=2&page_size=5',
      )

      expect(status).toBe(200)
      expect(body).toMatchObject({ page: 2, pageSize: 5, total: 7, totalPages: 2 })
      expect(firstRequest(body)).toMatchObject({
        id: 'offer-list',
        creatorName: ADMIN.name,
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z',
        cycle: {
          id: 'cycle-list',
          origin: 'URGENT',
          adminState: 'AWAITING_INFORMATION',
          lastValidatedAt: '2026-12-20T10:00:00.000Z',
        },
      })
      expect(calls.list).toEqual([
        {
          adminUserId: ADMIN.id,
          filters: {
            page: 2,
            pageSize: 5,
            type: 'URGENT',
            status: 'MATCHED',
            adminState: 'AWAITING_INFORMATION',
            activeCourse: 22841,
            activeCurricularYear: 2,
            activeStates: ['UNTREATED', 'AWAITING_INFORMATION'],
          },
        },
      ])
    })

    it('returns dashboard statistics without a query', async () => {
      const { calls, get } = createAdminExchangesApp()

      const { status, body } = await get(STATISTICS)

      expect(status).toBe(200)
      expect(body).toEqual(ADMIN_EXCHANGE_STATISTICS)
      expect(calls.statistics).toEqual([ADMIN.id])
    })

    it('rejects an unknown activeState before reading the repository', async () => {
      const { calls, get } = createAdminExchangesApp()

      const { status, body } = await get(`${LIST}?activeStates=NOPE`)

      expect(status).toBe(400)
      expect(errorCode(body)).toBe('invalid-active-states')
      expect(calls.list).toEqual([])
    })

    it('rejects an out-of-range page with the shared validation body', async () => {
      const { calls, get } = createAdminExchangesApp()

      const { status, body } = await get(`${LIST}?page=0`)

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
      expect(calls.list).toEqual([])
    })
  })

  describe('GET marketplace', () => {
    it('forwards scope filters and serializes the created date', async () => {
      const { calls, get } = createAdminExchangesApp({
        marketplacePage: { ...ADMIN_MARKETPLACE_PAGE, page: 3, pageSize: 4 },
      })

      const { status, body } = await get(
        `${MARKETPLACE}?status=OPEN&activeCourse=22841&activeCurricularYear=2` +
          '&activeStates=untreated&page=3&page_size=4',
      )

      expect(status).toBe(200)
      expect(body).toMatchObject({ page: 3, pageSize: 4, total: 1, totalPages: 1 })
      expect(firstOffer(body)).toMatchObject({
        id: 'offer-market',
        status: 'OPEN',
        createdAt: '2026-12-20T10:00:00.000Z',
      })
      expect(calls.marketplace).toEqual([
        {
          adminUserId: ADMIN.id,
          filters: {
            page: 3,
            pageSize: 4,
            status: 'OPEN',
            activeCourse: 22841,
            activeCurricularYear: 2,
            activeStates: ['UNTREATED'],
          },
        },
      ])
    })
  })

  describe('POST cycle decisions', () => {
    const cycle = buildClaimedOffer().cycle!
    const FRESH_CREATOR: ScheduleEnrollment = {
      occurrenceId: 587177,
      occurrenceYear: 2025,
      className: FROM_CLASS_NAME,
    }
    const approvalTarget = {
      kind: 'ok' as const,
      cycleId: 'cycle-reviewed',
      items: [
        {
          userId: ADMIN.id,
          occurrenceId: 587177,
          occurrenceYear: 2025,
          fromClassId: FROM_CLASS_ID,
          toClassId: TO_CLASS_ID,
        },
        {
          userId: CLAIMER.id,
          occurrenceId: 587177,
          occurrenceYear: 2025,
          fromClassId: TO_CLASS_ID,
          toClassId: FROM_CLASS_ID,
        },
      ],
    }

    for (const action of ['accept', 'reject', 'awaiting-information'] as const) {
      it(`returns the cycle touched by ${action}`, async () => {
        const app = createAdminExchangesApp({ decisions: { 'offer-decide': { kind: 'ok', cycle } } })

        const { status, body } = await app.post(decisionPath(action, 'offer-decide'))

        expect(status).toBe(200)
        expect(body).toMatchObject({ id: cycle.id, adminState: 'UNTREATED', origin: 'MARKETPLACE' })
        expect(app.calls.decisions).toEqual([
          { action, adminUserId: ADMIN.id, offerId: 'offer-decide', expectedCycleId: 'cycle-reviewed' },
        ])
      })
    }

    const failures: Array<[AdminExchangeDecision, number, string]> = [
      [{ kind: 'not-found' }, 404, 'not-found'],
      [{ kind: 'forbidden' }, 403, 'forbidden'],
      [{ kind: 'not-decidable' }, 409, 'admin-state-final'],
      [{ kind: 'no-pending-cycle' }, 409, 'no-pending-cycle'],
      [{ kind: 'cycle-changed', cycleId: 'cycle-new' }, 409, 'claim-changed'],
      [
        {
          kind: 'invalid-items',
          items: [{ userId: CLAIMER.id, occurrenceId: 587177, occurrenceYear: 2025, reason: 'not-enrolled' }],
        },
        409,
        'invalid-items',
      ],
    ]

    for (const [decision, statusCode, code] of failures) {
      it(`maps ${decision.kind} to ${statusCode} ${code}`, async () => {
        const { post } = createAdminExchangesApp({ decision })

        const { status, body } = await post(decisionPath('accept', 'offer-fail'))

        expect(status).toBe(statusCode)
        expect(errorCode(body)).toBe(code)
      })
    }

    it('rejects approval when a participant no longer holds their class in Sigarra without exchange writes', async () => {
      const app = createAdminExchangesApp({
        decisionTarget: approvalTarget,
        scheduleSync: {
          fetchEnrollments: async (userId) => (userId === ADMIN.id ? [FRESH_CREATOR] : []),
        },
      })

      const { status, body } = await app.post(decisionPath('accept', 'offer-stale'))

      expect(status).toBe(409)
      expect(errorCode(body)).toBe('exchange-enrollment-stale')
      expect(app.calls.decisions).toEqual([])
      expect(app.calls.decisionTargets).toEqual([{ adminUserId: ADMIN.id, offerId: 'offer-stale' }])
    })

    it('rejects approval when Sigarra is unavailable without exchange writes', async () => {
      const app = createAdminExchangesApp({
        decisionTarget: approvalTarget,
        scheduleSync: {
          fetchEnrollments: async () => {
            throw new Error('Sigarra is down')
          },
        },
      })

      const { status, body } = await app.post(decisionPath('accept', 'offer-unavailable'))

      expect(status).toBe(503)
      expect(errorCode(body)).toBe('sigarra-unavailable')
      expect(app.calls.decisions).toEqual([])
    })

    it('rejects approval when a fresh Sigarra class is missing from the catalog without exchange writes', async () => {
      const app = createAdminExchangesApp({
        decisionTarget: approvalTarget,
        scheduleSync: {
          fetchEnrollments: async () => [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
        },
      })

      const { status, body } = await app.post(decisionPath('accept', 'offer-missing-class'))

      expect(status).toBe(409)
      expect(errorCode(body)).toBe('schedule-classes-not-found')
      expect(app.calls.decisions).toEqual([])
    })

    it('returns target failures without reading Sigarra or approving', async () => {
      const app = createAdminExchangesApp({
        decisionTarget: { kind: 'forbidden' },
        scheduleSync: {
          fetchEnrollments: async () => {
            throw new Error('Sigarra should not be called')
          },
        },
      })

      const { status, body } = await app.post(decisionPath('accept', 'offer-forbidden'))

      expect(status).toBe(403)
      expect(errorCode(body)).toBe('forbidden')
      expect(app.calls.decisions).toEqual([])
    })

    it('answers 403 to a signed-in non-admin and changes nothing', async () => {
      const app = createAdminExchangesApp({ role: 'USER', decision: { kind: 'ok', cycle } })

      const { status, body } = await app.post(decisionPath('accept', 'offer-auth'))

      expect(status).toBe(403)
      expect(body).toEqual(FORBIDDEN_BODY)
      expect(app.calls.decisions).toEqual([])
    })

    it('rejects a decision without the reviewed cycle id', async () => {
      const app = createAdminExchangesApp({ decisions: { 'offer-decide': { kind: 'ok', cycle } } })

      const { status, body } = await app.post(`${LIST}/offer-decide/accept`)

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
      expect(app.calls.decisions).toEqual([])
    })
  })

  describe('POST assign', () => {
    const urgentOffer = () => buildOffer({ id: 'urgent-1', type: 'URGENT', status: 'OPEN', message: 'Overlapping lab' })

    const enrolled = {
      [ADMIN.id]: [FROM_CLASS_ID],
      [CLAIMER.id]: [TO_CLASS_ID],
    }

    const FRESH_CREATOR: ScheduleEnrollment = {
      occurrenceId: 587177,
      occurrenceYear: 2025,
      className: FROM_CLASS_NAME,
    }

    it('materialises the urgent offer through the shared use case with URGENT origin', async () => {
      const app = createAdminExchangesApp({
        offers: [urgentOffer()],
        knownUsers: [CLAIMER],
        enrolledClassIds: enrolled,
      })

      const { status, body } = await app.post(assignPath('urgent-1'), { body: { studentId: CLAIMER.id } })

      expect(status).toBe(201)
      expect(body).toMatchObject({ status: 'PENDING', origin: 'URGENT' })
      expect(app.calls.assignmentTargets).toEqual([{ adminUserId: ADMIN.id, offerId: 'urgent-1' }])
      expect(app.store.get('urgent-1')).toMatchObject({
        status: 'MATCHED',
        targetUserId: CLAIMER.id,
        cycle: { origin: 'URGENT' },
      })
    })

    it('rejects assignment when the assigned student no longer holds their class in Sigarra without exchange writes', async () => {
      const app = createAdminExchangesApp({
        offers: [urgentOffer()],
        knownUsers: [CLAIMER],
        enrolledClassIds: enrolled,
        scheduleSync: {
          fetchEnrollments: async (userId) => (userId === ADMIN.id ? [FRESH_CREATOR] : []),
        },
      })

      const { status, body } = await app.post(assignPath('urgent-1'), { body: { studentId: CLAIMER.id } })

      expect(status).toBe(409)
      expect(errorCode(body)).toBe('exchange-enrollment-stale')
      expect(app.store.get('urgent-1')).toMatchObject({ status: 'OPEN', cycle: null })
    })

    it('rejects assignment when Sigarra is unavailable without exchange writes', async () => {
      const app = createAdminExchangesApp({
        offers: [urgentOffer()],
        knownUsers: [CLAIMER],
        enrolledClassIds: enrolled,
        scheduleSync: {
          fetchEnrollments: async () => {
            throw new Error('Sigarra is down')
          },
        },
      })

      const { status, body } = await app.post(assignPath('urgent-1'), { body: { studentId: CLAIMER.id } })

      expect(status).toBe(503)
      expect(errorCode(body)).toBe('sigarra-unavailable')
      expect(app.store.get('urgent-1')).toMatchObject({ status: 'OPEN', cycle: null })
    })

    it('rejects assignment when a fresh Sigarra class is missing from the catalog without exchange writes', async () => {
      const app = createAdminExchangesApp({
        offers: [urgentOffer()],
        knownUsers: [CLAIMER],
        enrolledClassIds: enrolled,
        scheduleSync: {
          fetchEnrollments: async (userId) =>
            userId === ADMIN.id
              ? [FRESH_CREATOR]
              : [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
        },
      })

      const { status, body } = await app.post(assignPath('urgent-1'), { body: { studentId: CLAIMER.id } })

      expect(status).toBe(409)
      expect(errorCode(body)).toBe('schedule-classes-not-found')
      expect(app.store.get('urgent-1')).toMatchObject({ status: 'OPEN', cycle: null })
    })

    it('does not materialise when the admin target is refused', async () => {
      const failures: Array<[AdminUrgentAssignmentTarget, number, string]> = [
        [{ kind: 'forbidden' }, 403, 'forbidden'],
        [{ kind: 'not-found' }, 404, 'not-found'],
        [{ kind: 'not-urgent', offerType: 'MARKETPLACE' }, 409, 'not-urgent'],
        [{ kind: 'already-materialised' }, 409, 'already-claimed'],
        [{ kind: 'not-open', status: 'CANCELLED' }, 409, 'offer-not-open'],
      ]

      for (const [assignmentTarget, statusCode, code] of failures) {
        const app = createAdminExchangesApp({
          offers: [urgentOffer()],
          knownUsers: [CLAIMER],
          enrolledClassIds: enrolled,
          assignmentTarget,
        })

        const { status, body } = await app.post(assignPath('urgent-1'), { body: { studentId: CLAIMER.id } })

        expect(status).toBe(statusCode)
        expect(errorCode(body)).toBe(code)
        expect(app.store.get('urgent-1')).toMatchObject({ status: 'OPEN', cycle: null })
      }
    })

    it('does not materialise when the assigned student does not exist', async () => {
      const app = createAdminExchangesApp({
        offers: [urgentOffer()],
        enrolledClassIds: enrolled,
      })

      const { status, body } = await app.post(assignPath('urgent-1'), { body: { studentId: CLAIMER.id } })

      expect(status).toBe(404)
      expect(errorCode(body)).toBe('not-found')
      expect(app.store.get('urgent-1')).toMatchObject({ status: 'OPEN', cycle: null })
    })

    it('rejects a body without a student id before resolving the offer', async () => {
      const app = createAdminExchangesApp({ offers: [urgentOffer()] })

      const { status, body } = await app.post(assignPath('urgent-1'), { body: {} })

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
      expect(app.calls.assignmentTargets).toEqual([])
    })
  })
})
