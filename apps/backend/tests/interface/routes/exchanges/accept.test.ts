import { describe, expect, it } from 'bun:test'

import { TEST_USER } from '../support/auth-test-utils'
import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  ACCEPTED_AT,
  CLAIMER,
  OTHER_ADMIN,
  buildClaimedOffer,
  buildOffer,
  createExchangesApp,
} from '../support/exchange-test-utils'
import { FORBIDDEN_BODY } from '../support/http-test-utils'

const ACCEPT_PATH = '/v1/exchanges/offer-1/accept'

describe('exchange accept routes', () => {
  registerCatalogAuthGuard(createExchangesApp({ offers: [buildClaimedOffer()] }).app, [
    { method: 'POST', path: ACCEPT_PATH },
  ])

  it('accepts the creator side of the swap', async () => {
    const { post } = createExchangesApp({ offers: [buildClaimedOffer()] })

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
    const { post } = createExchangesApp({ sessionUser: CLAIMER, offers: [buildClaimedOffer()] })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({ items: [{ status: 'PENDING' }, { userId: CLAIMER.id, status: 'ACCEPTED' }] })
  })

  it('forbids anyone who is not part of the swap, admins included', async () => {
    const { post, store } = createExchangesApp({ sessionUser: OTHER_ADMIN, offers: [buildClaimedOffer()] })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
    expect(store.get('offer-1')?.cycle?.items.every((item) => item.status === 'PENDING')).toBe(true)
  })

  it('answers 404 for an unknown offer', async () => {
    const { post } = createExchangesApp()

    const { status, body } = await post('/v1/exchanges/missing/accept')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
  })

  it('answers 409 for an offer nobody has claimed yet', async () => {
    const { post } = createExchangesApp({ offers: [buildOffer()] })

    const { status, body } = await post(ACCEPT_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'no-pending-cycle' })
  })

  it('accepts only the swap the caller names', async () => {
    const { post, store } = createExchangesApp({ offers: [buildClaimedOffer()] })

    expect(await post(`${ACCEPT_PATH}?cycleId=replaced-cycle`)).toMatchObject({
      status: 409,
      body: { code: 'claim-changed' },
    })
    expect(store.get('offer-1')?.cycle).toMatchObject({ items: [{ status: 'PENDING' }, { status: 'PENDING' }] })
    expect((await post(`${ACCEPT_PATH}?cycleId=cycle-offer-1`)).status).toBe(200)
  })
})
