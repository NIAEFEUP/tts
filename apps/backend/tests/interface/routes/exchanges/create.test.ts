import { describe, expect, it } from 'bun:test'

import type { ExchangeRequest } from '@/domain/ports/exchange.repository'

import { TEST_USER } from '../support/auth-test-utils'
import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  CLOSED_PERIODS,
  FROM_CLASS_ID,
  FROM_CLASS_NAME,
  TO_CLASS_ID,
  createExchangesApp,
} from '../support/exchange-test-utils'
import { VALIDATION_ERROR_BODY } from '../support/http-test-utils'

const move = (overrides: Record<string, unknown> = {}) => ({
  occurrenceId: 587177,
  occurrenceYear: 2025,
  fromClassId: FROM_CLASS_ID,
  toClassId: TO_CLASS_ID,
  ...overrides,
})

const marketplaceBody = (overrides: Record<string, unknown> = {}) => ({
  type: 'MARKETPLACE',
  items: [move()],
  ...overrides,
})

const urgentBody = (overrides: Record<string, unknown> = {}) => ({
  type: 'URGENT',
  message: 'Overlapping mandatory lab',
  items: [move()],
  ...overrides,
})

const createOffer = (post: ReturnType<typeof createExchangesApp>['post'], body: unknown, query = '') =>
  post(`/v1/exchanges${query}`, { body })

describe('create exchange routes', () => {
  const guardApp = createExchangesApp()
  registerCatalogAuthGuard(guardApp.app, [{ method: 'POST', path: '/v1/exchanges', body: {} }])

  it('creates a marketplace offer with the move flat on it', async () => {
    const { post, store } = createExchangesApp()

    const { status, contentType, body } = await createOffer(post, marketplaceBody())

    expect(status).toBe(201)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({
      id: 'offer-1',
      type: 'MARKETPLACE',
      status: 'OPEN',
      message: null,
      occurrenceId: 587177,
      occurrenceYear: 2025,
      fromClassId: FROM_CLASS_ID,
      toClassId: TO_CLASS_ID,
    })
    expect(body).not.toHaveProperty('items')
    expect(body).not.toHaveProperty('cycle')
    expect(body).not.toHaveProperty('adminState')
    expect(Number.isNaN(Date.parse((body as { createdAt: string }).createdAt))).toBe(false)
    expect(store.get('offer-1')).toMatchObject({ creatorId: TEST_USER.id, cycle: null })
  })

  it('creates an urgent offer with its message', async () => {
    const { post } = createExchangesApp()

    const { status, body } = await createOffer(post, urgentBody())

    expect(status).toBe(201)
    expect(body).toMatchObject({ type: 'URGENT', status: 'OPEN', message: 'Overlapping mandatory lab' })
  })

  it('accepts a body userId that is the session user', async () => {
    const { post } = createExchangesApp()

    const { status } = await createOffer(post, marketplaceBody({ items: [move({ userId: TEST_USER.id })] }))

    expect(status).toBe(201)
  })

  it('rejects a direct exchange with a single move before writing', async () => {
    const { post, store } = createExchangesApp()

    const { status, body } = await createOffer(post, { type: 'DIRECT', items: [move()] })

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
    expect(store.size).toBe(0)
  })

  const invalidBodies: [string, unknown][] = [
    ['zero items', marketplaceBody({ items: [] })],
    ['two items', marketplaceBody({ items: [move(), move()] })],
    ['an urgent offer without a message', urgentBody({ message: undefined })],
    ['a marketplace offer with a message', marketplaceBody({ message: 'not allowed' })],
    ['a message over 2048 characters', urgentBody({ message: 'x'.repeat(2049) })],
    ['an occurrence id below int4', marketplaceBody({ items: [move({ occurrenceId: -2147483649 })] })],
    ['an occurrence id above int4', marketplaceBody({ items: [move({ occurrenceId: 2147483648 })] })],
    ['an occurrence year below int4', marketplaceBody({ items: [move({ occurrenceYear: -2147483649 })] })],
    ['an occurrence year above int4', marketplaceBody({ items: [move({ occurrenceYear: 2147483648 })] })],
    ['a from class id below int4', marketplaceBody({ items: [move({ fromClassId: -2147483649 })] })],
    ['a from class id above int4', marketplaceBody({ items: [move({ fromClassId: 2147483648 })] })],
    ['a to class id below int4', marketplaceBody({ items: [move({ toClassId: -2147483649 })] })],
    ['a to class id above int4', marketplaceBody({ items: [move({ toClassId: 2147483648 })] })],
  ]

  for (const [label, body] of invalidBodies) {
    it(`rejects ${label} with a 422 before writing`, async () => {
      const { post, store } = createExchangesApp()

      const response = await createOffer(post, body)

      expect(response.status).toBe(422)
      expect(response.body).toEqual(VALIDATION_ERROR_BODY)
      expect(store.size).toBe(0)
    })
  }

  it('rejects a move whose userId is not the session user', async () => {
    const { post, store } = createExchangesApp()

    const { status, body } = await createOffer(post, marketplaceBody({ items: [move({ userId: 'up202099999' })] }))

    expect(status).toBe(403)
    expect(body).toMatchObject({ code: 'forbidden' })
    expect(store.size).toBe(0)
  })

  it('rejects a move that leaves and joins the same class', async () => {
    const { post, store } = createExchangesApp()

    const { status, body } = await createOffer(post, marketplaceBody({ items: [move({ toClassId: FROM_CLASS_ID })] }))

    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'invalid-class' })
    expect(store.size).toBe(0)
  })

  it('rejects an unknown occurrence', async () => {
    const { post, store } = createExchangesApp()

    const { status, body } = await createOffer(post, marketplaceBody({ items: [move({ occurrenceId: 999999 })] }))

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
    expect(store.size).toBe(0)
  })

  it('rejects creation while the exchange period is closed', async () => {
    const { post, store } = createExchangesApp({ exchangePeriods: CLOSED_PERIODS })

    const { status, body } = await createOffer(post, marketplaceBody())

    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'exchange-period-closed' })
    expect(store.size).toBe(0)
  })

  it('rejects a creator who is not enrolled in the class they propose to leave', async () => {
    const { post, store } = createExchangesApp({ enrolledClassIds: {} })

    const { status, body } = await createOffer(post, marketplaceBody())

    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'not-enrolled' })
    expect(store.size).toBe(0)
  })

  it('regression #1170: repairs a stale local class before rejecting enrollment', async () => {
    const { post, store, enrollmentReplacements } = createExchangesApp({
      enrolledClassIds: {},
      scheduleSync: {
        fetchEnrollments: async (userId) =>
          userId === TEST_USER.id ? [{ occurrenceId: 587177, occurrenceYear: 2025, className: FROM_CLASS_NAME }] : [],
      },
    })

    const { status } = await createOffer(post, marketplaceBody())

    expect(status).toBe(201)
    expect(store.size).toBe(1)
    expect(enrollmentReplacements).toEqual([{ userId: TEST_USER.id, classIds: [FROM_CLASS_ID] }])
  })

  it('rejects a creator whose Sigarra class changed without exchange writes', async () => {
    const { post, store } = createExchangesApp({
      scheduleSync: { fetchEnrollments: async () => [] },
    })

    const { status, body } = await createOffer(post, marketplaceBody())

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'exchange-enrollment-stale' })
    expect((body as { error: string }).error).toMatch(/refresh/i)
    expect(store.size).toBe(0)
  })

  it('rejects creation when Sigarra is unavailable without exchange writes', async () => {
    const { post, store } = createExchangesApp({
      scheduleSync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
    })

    const { status, body } = await createOffer(post, marketplaceBody())

    expect(status).toBe(503)
    expect(body).toMatchObject({ code: 'sigarra-unavailable' })
    expect(store.size).toBe(0)
  })

  it('rejects creation when a fresh Sigarra class is missing from the catalog without exchange writes', async () => {
    const { post, store } = createExchangesApp({
      scheduleSync: {
        fetchEnrollments: async () => [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
      },
    })

    const { status, body } = await createOffer(post, marketplaceBody())

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'schedule-classes-not-found' })
    expect((body as { error: string }).error).not.toContain('2LEIC99')
    expect(store.size).toBe(0)
  })

  it('rejects a duplicate open offer with duplicate-request', async () => {
    const { post, store } = createExchangesApp()

    const first = await createOffer(post, marketplaceBody())
    const second = await createOffer(post, marketplaceBody())

    expect(first.status).toBe(201)
    expect(second.status).toBe(409)
    expect(second.body).toMatchObject({ code: 'duplicate-request' })
    expect(store.size).toBe(1)
  })

  it('cancels the previous open offer when replace=true', async () => {
    const { post, store } = createExchangesApp()

    const first = await createOffer(post, marketplaceBody())
    const second = await createOffer(post, marketplaceBody(), '?replace=true')

    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    expect(store.size).toBe(2)
    expect(store.get('offer-1')?.status).toBe('CANCELLED')
    expect(store.get('offer-2')?.status).toBe('OPEN')
  })

  it('leaves cancelling to an explicit replace, not a plain retry', async () => {
    const { post, store } = createExchangesApp()

    await createOffer(post, marketplaceBody())
    const retry = await createOffer(post, marketplaceBody(), '?replace=false')

    expect(retry.status).toBe(409)
    const [offer] = [...store.values()] as ExchangeRequest[]
    expect(offer.status).toBe('OPEN')
  })
})
