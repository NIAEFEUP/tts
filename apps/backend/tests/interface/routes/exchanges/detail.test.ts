import { describe, expect, it } from 'bun:test'

import type { AuthUser } from '@/core/auth/user'
import type { ExchangeRequest } from '@/domain/ports/exchange.repository'

import { ADMIN, TEST_USER } from '../support/auth-test-utils'
import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  CLAIMER,
  FROM_CLASS_ID,
  TO_CLASS_ID,
  buildClaimedOffer,
  createExchangesApp,
} from '../support/exchange-test-utils'
import { FORBIDDEN_BODY } from '../support/http-test-utils'

const OTHER_USER: AuthUser = {
  id: 'up202099998',
  name: 'Bruno Costa',
  email: 'up202099998@up.pt',
  role: 'USER',
}

function makeOffer(overrides: Partial<ExchangeRequest> = {}): ExchangeRequest {
  return {
    id: 'offer-1',
    creatorId: TEST_USER.id,
    targetUserId: null,
    type: 'MARKETPLACE',
    status: 'OPEN',
    message: null,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    fromClassId: FROM_CLASS_ID,
    toClassId: TO_CLASS_ID,
    createdAt: new Date('2026-11-29T10:00:00.000Z'),
    updatedAt: new Date('2026-11-29T10:00:00.000Z'),
    cycle: null,
    ...overrides,
  }
}

describe('exchange detail routes', () => {
  const guardApp = createExchangesApp({ offers: [makeOffer()] })
  registerCatalogAuthGuard(guardApp.app, ['/v1/exchanges/offer-1'])

  it('returns the flat offer to its creator', async () => {
    const { get } = createExchangesApp({ offers: [makeOffer()] })

    const { status, contentType, body } = await get('/v1/exchanges/offer-1')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual({
      id: 'offer-1',
      type: 'MARKETPLACE',
      status: 'OPEN',
      message: null,
      occurrenceId: 587177,
      occurrenceYear: 2025,
      fromClassId: FROM_CLASS_ID,
      toClassId: TO_CLASS_ID,
      createdAt: '2026-11-29T10:00:00.000Z',
    })
  })

  it('returns the direct exchange shape with its target and cycle', async () => {
    const offer = buildClaimedOffer()
    if (!offer.cycle) throw new Error('a claimed offer has a cycle')
    offer.type = 'DIRECT'
    offer.cycle.origin = 'DIRECT'
    const { get } = createExchangesApp({ offers: [offer] })

    const { status, body } = await get('/v1/exchanges/offer-1')

    expect(status).toBe(200)
    expect(body).toMatchObject({
      id: 'offer-1',
      type: 'DIRECT',
      status: 'MATCHED',
      targetUserId: CLAIMER.id,
      cycle: {
        id: offer.cycle.id,
        status: 'PENDING',
        origin: 'DIRECT',
        items: [
          { userId: TEST_USER.id, fromClassId: FROM_CLASS_ID, toClassId: TO_CLASS_ID },
          { userId: CLAIMER.id, fromClassId: TO_CLASS_ID, toClassId: FROM_CLASS_ID },
        ],
      },
    })
  })

  it('returns the offer to its target user', async () => {
    const offer = makeOffer({ type: 'URGENT', message: 'Overlapping lab', targetUserId: OTHER_USER.id })
    const { get } = createExchangesApp({ sessionUser: OTHER_USER, offers: [offer] })

    const { status, body } = await get('/v1/exchanges/offer-1')

    expect(status).toBe(200)
    expect(body).toMatchObject({ id: 'offer-1', type: 'URGENT', message: 'Overlapping lab' })
  })

  it('returns any offer to an admin', async () => {
    const offer = makeOffer({ creatorId: OTHER_USER.id })
    const { get } = createExchangesApp({ sessionUser: ADMIN, offers: [offer] })

    const { status } = await get('/v1/exchanges/offer-1')

    expect(status).toBe(200)
  })

  it('rejects a signed-in user who is neither participant nor admin', async () => {
    const offer = makeOffer({ creatorId: OTHER_USER.id, targetUserId: 'up202099997' })
    const { get } = createExchangesApp({ offers: [offer] })

    const { status, body } = await get('/v1/exchanges/offer-1')

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
  })

  it('answers not-found for an unknown id', async () => {
    const { get } = createExchangesApp({ offers: [makeOffer()] })

    const { status, body } = await get('/v1/exchanges/does-not-exist')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
  })
})
