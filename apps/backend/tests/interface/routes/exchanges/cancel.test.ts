import { describe, expect, it } from 'bun:test'

import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import { CLAIMER, OTHER_ADMIN, buildClaimedOffer, buildOffer, createExchangesApp } from '../support/exchange-test-utils'
import { FORBIDDEN_BODY } from '../support/http-test-utils'

const CANCEL_PATH = '/v1/exchanges/offer-1'

describe('exchange cancel routes', () => {
  registerCatalogAuthGuard(createExchangesApp({ offers: [buildOffer()] }).app, [
    { method: 'DELETE', path: CANCEL_PATH },
  ])

  it('lets the creator cancel an open offer', async () => {
    const { del, store } = createExchangesApp({ offers: [buildOffer()] })

    const { status, contentType, body } = await del(CANCEL_PATH)

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({ id: 'offer-1', status: 'CANCELLED' })
    expect(store.get('offer-1')?.status).toBe('CANCELLED')
  })

  it('cancels a claimed offer with the creator as the reason', async () => {
    const { del, store, cancelReasons } = createExchangesApp({ offers: [buildClaimedOffer()] })

    const { status, body } = await del(CANCEL_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({ status: 'CANCELLED' })
    expect(store.get('offer-1')?.status).toBe('CANCELLED')
    expect(cancelReasons.get('cycle-offer-1')).toBe('Cancelled by the offer creator')
  })

  it('lets an admin cancel a claimed offer, with the admin as the reason', async () => {
    const { del, store, cancelReasons } = createExchangesApp({
      sessionUser: OTHER_ADMIN,
      offers: [buildClaimedOffer()],
    })

    const { status } = await del(CANCEL_PATH)

    expect(status).toBe(200)
    expect(store.get('offer-1')?.status).toBe('CANCELLED')
    expect(cancelReasons.get('cycle-offer-1')).toBe('Cancelled by an admin')
  })

  it('forbids the claimer from cancelling, so only the creator or an admin can', async () => {
    const { del, store } = createExchangesApp({ sessionUser: CLAIMER, offers: [buildClaimedOffer()] })

    const { status, body } = await del(CANCEL_PATH)

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
    expect(store.get('offer-1')?.status).toBe('MATCHED')
  })

  it('answers 404 for an unknown offer', async () => {
    const { del } = createExchangesApp()

    const { status, body } = await del('/v1/exchanges/missing')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
  })

  it('answers 409 for an offer that is already cancelled', async () => {
    const { del } = createExchangesApp({ offers: [buildOffer({ status: 'CANCELLED' })] })

    const { status, body } = await del(CANCEL_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'offer-closed' })
  })

  it('answers 409 once every participant has accepted the swap', async () => {
    const claimed = buildClaimedOffer()
    if (!claimed.cycle) throw new Error('a claimed offer has a cycle')
    claimed.cycle.status = 'ACCEPTED'
    const { del, store } = createExchangesApp({ offers: [claimed] })

    const { status, body } = await del(CANCEL_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'cycle-accepted' })
    expect(store.get('offer-1')?.status).toBe('MATCHED')
  })
})
