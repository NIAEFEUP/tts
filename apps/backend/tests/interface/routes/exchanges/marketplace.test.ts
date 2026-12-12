import { describe, expect, it } from 'bun:test'

import type { AuthUser } from '@/core/auth/user'
import type { MarketplaceFilters, MarketplaceOffer } from '@/domain/ports/exchange.repository'

import { ADMIN, TEST_USER } from '../support/auth-test-utils'
import { VALIDATION_ERROR_BODY, registerCatalogAuthGuard } from '../support/catalog-test-utils'
import { createUsersApp } from '../support/user-test-utils'

const offer: MarketplaceOffer = {
  id: 'offer-1',
  creator: { id: '202399999', name: 'Ana Silva' },
  status: 'OPEN',
  occurrenceId: 587177,
  occurrenceYear: 2025,
  fromClassId: 501,
  toClassId: 502,
  createdAt: new Date('2025-09-02T10:00:00.000Z'),
}

/** An app whose marketplace returns one page with `offer`, recording the filters it was asked for. */
function createMarketplaceApp(sessionUser: AuthUser = TEST_USER) {
  const calls: MarketplaceFilters[] = []
  const { app, get } = createUsersApp(
    undefined,
    undefined,
    {
      findMarketplace: async (filters) => {
        calls.push(filters)
        return { current: filters.page, hasNext: true, hasPrevious: filters.page > 1, data: [offer] }
      },
    },
    sessionUser,
  )
  return { app, get, calls }
}

const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64')

describe('marketplace routes', () => {
  const { app, get, calls } = createMarketplaceApp()

  registerCatalogAuthGuard(app, ['/v1/exchanges?type=MARKETPLACE'])

  it('lists open offers of other students, newest first, with ISO dates and pagination metadata', async () => {
    const { status, contentType, body } = await get('/v1/exchanges?type=MARKETPLACE')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual({
      page: { current: 1, has_next: true, has_previous: false },
      data: [{ ...offer, createdAt: '2025-09-02T10:00:00.000Z' }],
    })
    expect(calls.at(-1)).toEqual({
      viewerId: TEST_USER.id,
      onlyTakeable: true,
      status: 'OPEN',
      occurrenceId: undefined,
      occurrenceIds: [],
      fromClassNames: {},
      page: 1,
      limit: 10,
    })
  })

  it('passes every filter and the pagination to the repository', async () => {
    const classesFilter = base64([['BD', ['1LEIC01', '1LEIC02']]])
    const { status, body } = await get(
      `/v1/exchanges?type=MARKETPLACE&status=MATCHED&occurrence=587177&courseUnitNameFilter=587177,587179&classesFilter=${classesFilter}&page=2&limit=5`,
    )

    expect(status).toBe(200)
    expect(body).toMatchObject({ page: { current: 2, has_next: true, has_previous: true } })
    expect(calls.at(-1)).toEqual({
      viewerId: TEST_USER.id,
      onlyTakeable: true,
      status: 'MATCHED',
      occurrenceId: 587177,
      occurrenceIds: [587177, 587179],
      fromClassNames: { BD: ['1LEIC01', '1LEIC02'] },
      page: 2,
      limit: 5,
    })
  })

  it('lists every offer for an admin, not only the ones they can take', async () => {
    const admin = createMarketplaceApp(ADMIN)

    const { status } = await admin.get('/v1/exchanges?type=MARKETPLACE')

    expect(status).toBe(200)
    expect(admin.calls.at(-1)).toMatchObject({ viewerId: ADMIN.id, onlyTakeable: false })
  })

  it('treats the empty filters the marketplace screen sends as no filter', async () => {
    const { status } = await get(`/v1/exchanges?type=MARKETPLACE&courseUnitNameFilter=&classesFilter=${base64([])}`)

    expect(status).toBe(200)
    expect(calls.at(-1)).toMatchObject({ occurrenceIds: [], fromClassNames: {} })
  })

  const invalidQueries: [string, string][] = [
    ['a missing type', ''],
    ['a type other than MARKETPLACE', 'type=DIRECT'],
    ['an unknown status', 'type=MARKETPLACE&status=PENDING'],
    ['a non-numeric occurrence', 'type=MARKETPLACE&occurrence=abc'],
    ['a page below 1', 'type=MARKETPLACE&page=0'],
    ['a non-integer page', 'type=MARKETPLACE&page=1.5'],
    ['a limit below 1', 'type=MARKETPLACE&limit=0'],
    ['a limit above 100', 'type=MARKETPLACE&limit=101'],
    ['a non-integer limit', 'type=MARKETPLACE&limit=1.5'],
    ['an occurrence above int4', 'type=MARKETPLACE&occurrence=2147483648'],
    ['non-numeric course unit ids', 'type=MARKETPLACE&courseUnitNameFilter=BD,COMP'],
    ['a course unit id above int4', 'type=MARKETPLACE&courseUnitNameFilter=1,2147483648'],
    ['a course unit id too long for a number', `type=MARKETPLACE&courseUnitNameFilter=${'9'.repeat(400)}`],
    ['a classesFilter that is not base64 JSON', 'type=MARKETPLACE&classesFilter=not-json'],
    ['a classesFilter with the wrong shape', `type=MARKETPLACE&classesFilter=${base64([['BD', '1LEIC01']])}`],
    ['a classesFilter sent as an object', `type=MARKETPLACE&classesFilter=${base64({ BD: ['1LEIC01'] })}`],
  ]

  for (const [label, query] of invalidQueries) {
    it(`rejects ${label} with a 422 before reaching the repository`, async () => {
      const before = calls.length
      const { status, body } = await get(`/v1/exchanges?${query}`)

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
      expect(calls.length).toBe(before)
    })
  }
})
