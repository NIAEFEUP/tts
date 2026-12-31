import { describe, expect, it } from 'bun:test'

import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'
import { TEST_USER } from '../support/auth-test-utils'
import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  CLAIMER,
  CLOSED_PERIODS,
  FROM_CLASS_ID,
  FROM_CLASS_NAME,
  TO_CLASS_ID,
  TO_CLASS_NAME,
  buildOffer,
  createExchangesApp,
} from '../support/exchange-test-utils'
import type { ExchangesAppOptions } from '../support/exchange-test-utils'

const CLAIM_PATH = '/v1/exchanges/offer-1/claim'

// The creator holds the class they offer to leave; the claimer holds the class
// the offer wants. Every test starts from this valid pair and breaks one thing.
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

function claimApp(options: ExchangesAppOptions = {}) {
  return createExchangesApp({
    sessionUser: CLAIMER,
    offers: [buildOffer()],
    enrolledClassIds: BOTH_ENROLLED,
    ...options,
  })
}

describe('exchange claim routes', () => {
  registerCatalogAuthGuard(claimApp().app, [{ method: 'POST', path: CLAIM_PATH }])

  it('creates a pending cycle with both moves and marks the offer matched', async () => {
    const { post, store } = claimApp()

    const { status, contentType, body } = await post(CLAIM_PATH)

    expect(status).toBe(201)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({
      id: 'cycle-offer-1',
      status: 'PENDING',
      adminState: 'UNTREATED',
      origin: 'MARKETPLACE',
      createdAt: '2026-11-30T10:00:00.000Z',
      updatedAt: '2026-11-30T10:00:00.000Z',
    })
    expect(store.get('offer-1')).toMatchObject({ status: 'MATCHED', targetUserId: CLAIMER.id })
  })

  it('answers 409 when the offer was already claimed', async () => {
    const { post } = claimApp()

    await post(CLAIM_PATH)
    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'already-claimed' })
  })

  it('answers 409 when the offer is no longer open', async () => {
    const { post } = claimApp({ offers: [buildOffer({ status: 'CANCELLED' })] })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'offer-not-open' })
  })

  it('answers 409 when the creator no longer holds the class they offered', async () => {
    const { post } = claimApp({ enrolledClassIds: { [CLAIMER.id]: [TO_CLASS_ID] } })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'creator-not-enrolled' })
  })

  it('rejects claiming your own offer', async () => {
    const { post } = claimApp({ sessionUser: TEST_USER })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'own-offer' })
  })

  it('rejects a claimer who does not hold the class the offer asks for', async () => {
    const { post, store } = claimApp({ enrolledClassIds: { [TEST_USER.id]: [FROM_CLASS_ID] } })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'not-enrolled' })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', targetUserId: null, cycle: null })
  })

  it('answers 404 for an unknown offer', async () => {
    const { post } = claimApp()

    const { status, body } = await post('/v1/exchanges/missing/claim')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
  })

  it('answers an urgent request id like an unknown one, so private requests stay hidden', async () => {
    // With the period closed, so the answer proves the period is not checked
    // before the offer type.
    const { post, store } = claimApp({
      offers: [buildOffer({ type: 'URGENT', message: 'Work schedule' })],
      exchangePeriods: CLOSED_PERIODS,
    })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', cycle: null })
  })

  it('rejects a claim when the creator no longer holds their class in Sigarra without exchange writes', async () => {
    const { post, store } = claimApp({
      scheduleSync: {
        fetchEnrollments: async (userId) => (userId === TEST_USER.id ? [] : [FRESH_CLAIMER]),
      },
    })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'exchange-enrollment-stale' })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', targetUserId: null, cycle: null })
  })

  it('rejects a claim when the claimer no longer holds their class in Sigarra without exchange writes', async () => {
    const { post, store } = claimApp({
      scheduleSync: {
        fetchEnrollments: async (userId) => (userId === TEST_USER.id ? [FRESH_CREATOR] : []),
      },
    })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'exchange-enrollment-stale' })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', targetUserId: null, cycle: null })
  })

  it('rejects a claim when Sigarra is unavailable without exchange writes', async () => {
    const { post, store } = claimApp({
      scheduleSync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
    })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(503)
    expect(body).toMatchObject({ code: 'sigarra-unavailable' })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', targetUserId: null, cycle: null })
  })

  it('rejects a claim when a fresh Sigarra class is missing from the catalog without exchange writes', async () => {
    const { post, store } = claimApp({
      scheduleSync: {
        fetchEnrollments: async () => [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
      },
    })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'schedule-classes-not-found' })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', targetUserId: null, cycle: null })
  })

  it('rejects a claim once the exchange period has closed', async () => {
    const { post, store } = claimApp({ exchangePeriods: CLOSED_PERIODS })

    const { status, body } = await post(CLAIM_PATH)

    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'exchange-period-closed' })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', cycle: null })
  })
})
