import { describe, expect, it } from 'bun:test'

import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  CLAIMER,
  OTHER_ADMIN,
  STRANGER,
  buildClaimedOffer,
  buildOffer,
  createExchangesApp,
} from '../support/exchange-test-utils'
import { FORBIDDEN_BODY } from '../support/http-test-utils'

const WITHDRAW_PATH = '/v1/exchanges/offer-1/claim'

describe('exchange withdraw-claim routes', () => {
  registerCatalogAuthGuard(createExchangesApp({ offers: [buildClaimedOffer()] }).app, [
    { method: 'DELETE', path: WITHDRAW_PATH },
  ])

  it('lets the claimer back out, reopening the offer', async () => {
    const { del, store, cancelReasons } = createExchangesApp({ sessionUser: CLAIMER, offers: [buildClaimedOffer()] })

    const { status, contentType, body } = await del(WITHDRAW_PATH)

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({ id: 'offer-1', status: 'OPEN' })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', targetUserId: null, cycle: { status: 'CANCELLED' } })
    expect(cancelReasons.get('cycle-offer-1')).toBe('Claim withdrawn by the claimer')
  })

  it('lets the creator reject the claimer', async () => {
    const { del, store, cancelReasons } = createExchangesApp({ offers: [buildClaimedOffer()] })

    const { status } = await del(WITHDRAW_PATH)

    expect(status).toBe(200)
    expect(store.get('offer-1')?.status).toBe('OPEN')
    expect(cancelReasons.get('cycle-offer-1')).toBe('Claim rejected by the offer creator')
  })

  it('lets an admin withdraw the claim', async () => {
    const { del, store, cancelReasons } = createExchangesApp({
      sessionUser: OTHER_ADMIN,
      offers: [buildClaimedOffer()],
    })

    const { status } = await del(WITHDRAW_PATH)

    expect(status).toBe(200)
    expect(store.get('offer-1')?.status).toBe('OPEN')
    expect(cancelReasons.get('cycle-offer-1')).toBe('Claim withdrawn by an admin')
  })

  it('forbids anyone else', async () => {
    const { del, store } = createExchangesApp({ sessionUser: STRANGER, offers: [buildClaimedOffer()] })

    const { status, body } = await del(WITHDRAW_PATH)

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
    expect(store.get('offer-1')?.status).toBe('MATCHED')
  })

  it('answers 404 for an unknown offer', async () => {
    const { del } = createExchangesApp()

    const { status, body } = await del('/v1/exchanges/missing/claim')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
  })

  it('answers 409 for an offer nobody claimed', async () => {
    const { del } = createExchangesApp({ offers: [buildOffer()] })

    const { status, body } = await del(WITHDRAW_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'no-pending-cycle' })
  })

  describe('regression #868', () => {
    // https://github.com/NIAEFEUP/tts/issues/868 — a repeated withdrawal answered
    // 403, because once the claim is gone the claimer is no longer the claimer.
    it('answers 409, not 403, when the claimer withdraws twice', async () => {
      const { del } = createExchangesApp({ sessionUser: CLAIMER, offers: [buildClaimedOffer()] })

      expect((await del(WITHDRAW_PATH)).status).toBe(200)
      const { status, body } = await del(WITHDRAW_PATH)

      expect(status).toBe(409)
      expect(body).toMatchObject({ code: 'no-pending-cycle' })
    })
  })

  it('answers 409 once every participant has accepted the swap', async () => {
    const claimed = buildClaimedOffer()
    if (!claimed.cycle) throw new Error('a claimed offer has a cycle')
    claimed.cycle.status = 'ACCEPTED'
    const { del, store } = createExchangesApp({ sessionUser: CLAIMER, offers: [claimed] })

    const { status, body } = await del(WITHDRAW_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'cycle-accepted' })
    expect(store.get('offer-1')?.status).toBe('MATCHED')
  })
})
