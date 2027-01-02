import { describe, expect, it } from 'bun:test'

import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'
import { TEST_USER } from '../support/auth-test-utils'
import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  ACCEPTED_AT,
  CLAIMER,
  FROM_CLASS_ID,
  FROM_CLASS_NAME,
  OTHER_ADMIN,
  TO_CLASS_ID,
  TO_CLASS_NAME,
  buildClaimedOffer,
  buildOffer,
  createExchangesApp,
} from '../support/exchange-test-utils'
import type { ExchangesAppOptions } from '../support/exchange-test-utils'
import { FORBIDDEN_BODY } from '../support/http-test-utils'

const ACCEPT_PATH = '/v1/exchanges/offer-1/accept'

const BOTH_ENROLLED = { [TEST_USER.id]: [FROM_CLASS_ID], [CLAIMER.id]: [TO_CLASS_ID] }

const FRESH_CREATOR: ScheduleEnrollment = {
  occurrenceId: 587177,
  occurrenceYear: 2025,
  className: FROM_CLASS_NAME,
}
const FRESH_CLAIMER: ScheduleEnrollment = {
  occurrenceId: 587177,
  occurrenceYear: 2025,
  className: TO_CLASS_NAME,
}

function acceptApp(options: ExchangesAppOptions = {}) {
  return createExchangesApp({ enrolledClassIds: BOTH_ENROLLED, ...options })
}

describe('exchange accept routes', () => {
  registerCatalogAuthGuard(acceptApp({ offers: [buildClaimedOffer()] }).app, [{ method: 'POST', path: ACCEPT_PATH }])

  it('accepts the creator side of the swap', async () => {
    const { post } = acceptApp({ offers: [buildClaimedOffer()] })

    const { status, contentType, body } = await post(ACCEPT_PATH)

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({
      id: 'cycle-offer-1',
      items: [
        { userId: TEST_USER.id, status: 'ACCEPTED', acceptedAt: ACCEPTED_AT.toISOString() },
        { userId: CLAIMER.id, status: 'PENDING', acceptedAt: null },
      ],
    })
  })

  it('accepts the claimer side of the swap', async () => {
    const { post } = acceptApp({ sessionUser: CLAIMER, offers: [buildClaimedOffer()] })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({ items: [{ status: 'PENDING' }, { userId: CLAIMER.id, status: 'ACCEPTED' }] })
  })

  it('forbids anyone who is not part of the swap, admins included', async () => {
    const { post, store } = acceptApp({ sessionUser: OTHER_ADMIN, offers: [buildClaimedOffer()] })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
    expect(store.get('offer-1')?.cycle?.items.every((item) => item.status === 'PENDING')).toBe(true)
  })

  it('answers 404 for an unknown offer', async () => {
    const { post } = acceptApp()

    const { status, body } = await post('/v1/exchanges/missing/accept')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
  })

  it('answers 409 for an offer nobody has claimed yet', async () => {
    const { post } = acceptApp({ offers: [buildOffer()] })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'no-pending-cycle' })
  })

  it('accepts only the swap the caller names', async () => {
    const { post, store } = acceptApp({ offers: [buildClaimedOffer()] })

    expect(await post(`${ACCEPT_PATH}?cycleId=replaced-cycle`)).toMatchObject({
      status: 409,
      body: { code: 'claim-changed' },
    })
    expect(store.get('offer-1')?.cycle).toMatchObject({ items: [{ status: 'PENDING' }, { status: 'PENDING' }] })
    expect((await post(`${ACCEPT_PATH}?cycleId=cycle-offer-1`)).status).toBe(200)
  })

  it('rejects acceptance when the creator no longer holds their class in Sigarra without exchange writes', async () => {
    const { post, store } = acceptApp({
      sessionUser: CLAIMER,
      offers: [buildClaimedOffer()],
      scheduleSync: {
        fetchEnrollments: async (userId) => (userId === TEST_USER.id ? [] : [FRESH_CLAIMER]),
      },
    })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'exchange-enrollment-stale' })
    expect(store.get('offer-1')?.cycle).toMatchObject({
      status: 'PENDING',
      items: [{ status: 'PENDING' }, { status: 'PENDING' }],
    })
  })

  it('rejects acceptance when the other participant no longer holds their class in Sigarra without exchange writes', async () => {
    const { post, store } = acceptApp({
      offers: [buildClaimedOffer()],
      scheduleSync: {
        fetchEnrollments: async (userId) => (userId === TEST_USER.id ? [FRESH_CREATOR] : []),
      },
    })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'exchange-enrollment-stale' })
    expect(store.get('offer-1')?.cycle).toMatchObject({
      status: 'PENDING',
      items: [{ status: 'PENDING' }, { status: 'PENDING' }],
    })
  })

  it('returns 200 unchanged on a retry after the caller already accepted, even when Sigarra is down', async () => {
    const accepted = buildClaimedOffer()
    accepted.cycle!.items[0]!.status = 'ACCEPTED'
    accepted.cycle!.items[0]!.acceptedAt = ACCEPTED_AT
    const { post } = acceptApp({
      offers: [accepted],
      scheduleSync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
    })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      items: [
        { userId: TEST_USER.id, status: 'ACCEPTED' },
        { userId: CLAIMER.id, status: 'PENDING' },
      ],
    })
  })

  it('accepts after admin approval without rechecking stale Sigarra enrollments', async () => {
    const treated = buildClaimedOffer()
    treated.cycle!.adminState = 'TREATED'
    const { post } = acceptApp({
      offers: [treated],
      scheduleSync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
    })

    expect((await post(ACCEPT_PATH)).status).toBe(200)
  })

  it('rejects acceptance when Sigarra is unavailable without exchange writes', async () => {
    const { post, store } = acceptApp({
      offers: [buildClaimedOffer()],
      scheduleSync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
    })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(503)
    expect(body).toMatchObject({ code: 'sigarra-unavailable' })
    expect(store.get('offer-1')?.cycle).toMatchObject({
      status: 'PENDING',
      items: [{ status: 'PENDING' }, { status: 'PENDING' }],
    })
  })

  it('rejects acceptance when a fresh Sigarra class is missing from the catalog without exchange writes', async () => {
    const { post, store } = acceptApp({
      offers: [buildClaimedOffer()],
      scheduleSync: {
        fetchEnrollments: async () => [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
      },
    })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'schedule-classes-not-found' })
    expect(store.get('offer-1')?.cycle).toMatchObject({
      status: 'PENDING',
      items: [{ status: 'PENDING' }, { status: 'PENDING' }],
    })
  })
})
