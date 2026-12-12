import { describe, expect, it } from 'bun:test'

import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import { CLAIMER, OTHER_ADMIN, buildClaimedOffer, buildOffer, createExchangesApp } from '../support/exchange-test-utils'
import type { ExchangeRequest } from '@/domain/ports/exchange.repository'
import { FORBIDDEN_BODY, VALIDATION_ERROR_BODY } from '../support/http-test-utils'

const MESSAGE_PATH = '/v1/exchanges/offer-1/message'
const UPDATED_MESSAGE = 'Exames sobrepostos, preciso de trocar'

/** An open URGENT offer by the default test user. */
function buildUrgentOffer(overrides: Partial<ExchangeRequest> = {}): ExchangeRequest {
  return buildOffer({ type: 'URGENT', message: 'Overlapping mandatory lab', ...overrides })
}

describe('exchange message routes', () => {
  registerCatalogAuthGuard(createExchangesApp({ offers: [buildUrgentOffer()] }).app, [
    { method: 'PUT', path: MESSAGE_PATH, body: { message: UPDATED_MESSAGE } },
  ])

  it('lets the creator rewrite the justification of an open urgent offer', async () => {
    const { put, store } = createExchangesApp({ offers: [buildUrgentOffer()] })

    const { status, contentType, body } = await put(MESSAGE_PATH, { body: { message: UPDATED_MESSAGE } })

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({ id: 'offer-1', type: 'URGENT', status: 'OPEN', message: UPDATED_MESSAGE })
    expect(store.get('offer-1')).toMatchObject({ status: 'OPEN', message: UPDATED_MESSAGE })
  })

  it("forbids another student from editing someone else's justification", async () => {
    const { put, store } = createExchangesApp({ sessionUser: CLAIMER, offers: [buildUrgentOffer()] })

    const { status, body } = await put(MESSAGE_PATH, { body: { message: UPDATED_MESSAGE } })

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
    expect(store.get('offer-1')?.message).toBe('Overlapping mandatory lab')
  })

  it('forbids an admin who is not the creator, exactly as it forbids a student', async () => {
    const { put, store } = createExchangesApp({ sessionUser: OTHER_ADMIN, offers: [buildUrgentOffer()] })

    const { status, body } = await put(MESSAGE_PATH, { body: { message: UPDATED_MESSAGE } })

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
    expect(store.get('offer-1')?.message).toBe('Overlapping mandatory lab')
  })

  it('forbids the claimer of a matched offer, since the edit is the creator’s act', async () => {
    const { put } = createExchangesApp({
      sessionUser: CLAIMER,
      offers: [{ ...buildClaimedOffer(), type: 'URGENT', message: 'Overlapping mandatory lab' }],
    })

    const { status, body } = await put(MESSAGE_PATH, { body: { message: UPDATED_MESSAGE } })

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
  })

  it('answers 409 not-urgent for a marketplace offer', async () => {
    const { put, store } = createExchangesApp({ offers: [buildOffer()] })

    const { status, body } = await put(MESSAGE_PATH, { body: { message: UPDATED_MESSAGE } })

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'not-urgent' })
    expect(store.get('offer-1')?.message).toBeNull()
  })

  it('answers 409 offer-not-open once the urgent offer is claimed', async () => {
    const { put, store } = createExchangesApp({
      offers: [{ ...buildClaimedOffer(), type: 'URGENT', message: 'Overlapping mandatory lab' }],
    })

    const { status, body } = await put(MESSAGE_PATH, { body: { message: UPDATED_MESSAGE } })

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'offer-not-open' })
    expect(store.get('offer-1')?.message).toBe('Overlapping mandatory lab')
  })

  it('answers 409 offer-not-open once the urgent offer is cancelled', async () => {
    const { put } = createExchangesApp({ offers: [buildUrgentOffer({ status: 'CANCELLED' })] })

    const { status, body } = await put(MESSAGE_PATH, { body: { message: UPDATED_MESSAGE } })

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'offer-not-open' })
  })

  it('answers 404 for an unknown offer', async () => {
    const { put } = createExchangesApp()

    const { status, body } = await put('/v1/exchanges/missing/message', { body: { message: UPDATED_MESSAGE } })

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
  })

  it('rejects a justification longer than the legacy 2048 characters', async () => {
    const { put, store } = createExchangesApp({ offers: [buildUrgentOffer()] })

    const { status, body } = await put(MESSAGE_PATH, { body: { message: 'a'.repeat(2049) } })

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
    expect(store.get('offer-1')?.message).toBe('Overlapping mandatory lab')
  })

  it('rejects an empty justification, since the message can never be cleared', async () => {
    const { put, store } = createExchangesApp({ offers: [buildUrgentOffer()] })

    const { status, body } = await put(MESSAGE_PATH, { body: { message: '' } })

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
    expect(store.get('offer-1')?.message).toBe('Overlapping mandatory lab')
  })

  it('rejects a missing justification', async () => {
    const { put } = createExchangesApp({ offers: [buildUrgentOffer()] })

    const { status, body } = await put(MESSAGE_PATH, { body: {} })

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })
})
