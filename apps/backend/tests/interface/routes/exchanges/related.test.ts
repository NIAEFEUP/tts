import { describe, expect, it } from 'bun:test'

import { TEST_USER } from '../support/auth-test-utils'
import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import { CLAIMER, FROM_CLASS_ID, TO_CLASS_ID, buildOffer, createExchangesApp } from '../support/exchange-test-utils'

const path = '/v1/exchanges/offer-1/related'

describe('related exchange routes', () => {
  registerCatalogAuthGuard(createExchangesApp({ offers: [buildOffer()] }).app, [path])

  it('classifies a visible reversed move and a visible competing move', async () => {
    const offer = buildOffer()
    const { get } = createExchangesApp({
      enrolledClassIds: { [TEST_USER.id]: [FROM_CLASS_ID, TO_CLASS_ID] },
      offers: [
        offer,
        buildOffer({ id: 'reverse', creatorId: CLAIMER.id, fromClassId: TO_CLASS_ID, toClassId: FROM_CLASS_ID }),
        buildOffer({ id: 'competing', creatorId: CLAIMER.id }),
      ],
    })

    const { status, body } = await get(path)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      page: { current: 1, has_next: false, has_previous: false },
      data: [
        { id: 'reverse', relation: 'compatible', createdAt: offer.createdAt.toISOString() },
        { id: 'competing', relation: 'conflicting' },
      ],
    })
  })

  it('forwards the requested page and limit to the repository', async () => {
    const offer = buildOffer()
    const { get, relatedCalls } = createExchangesApp({ offers: [offer] })

    expect(await get(`${path}?page=2&limit=2`)).toMatchObject({ status: 200 })
    expect(relatedCalls).toEqual([{ viewerId: TEST_USER.id, isAdmin: false, offer, page: 2, limit: 2 }])
  })

  it('allows a student enrolled in the destination class to use a marketplace offer as the reference', async () => {
    const { get } = createExchangesApp({
      offers: [buildOffer({ creatorId: CLAIMER.id })],
      enrolledClassIds: { [TEST_USER.id]: [TO_CLASS_ID] },
    })

    expect(await get(path)).toMatchObject({ status: 200, body: { data: [] } })
  })

  it('refuses to look up related offers for a private reference offer', async () => {
    const { get, relatedCalls } = createExchangesApp({
      offers: [buildOffer({ creatorId: CLAIMER.id, type: 'URGENT', message: 'Personal justification' })],
      enrolledClassIds: { [TEST_USER.id]: [TO_CLASS_ID] },
    })

    expect(await get(path)).toMatchObject({ status: 403, body: { code: 'forbidden' } })
    expect(relatedCalls).toHaveLength(0)
  })

  it('returns not-found for an unknown offer and rejects invalid pagination', async () => {
    const { get } = createExchangesApp()

    expect(await get(path)).toMatchObject({ status: 404, body: { code: 'not-found' } })
    expect(await get(`${path}?limit=101`)).toMatchObject({ status: 422, body: { code: 'validation-error' } })
  })
})
