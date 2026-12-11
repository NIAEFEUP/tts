import { describe, expect, it } from 'bun:test'

import { createCatalogApp, OCCURRENCES, registerCatalogAuthGuard } from '../support/catalog-test-utils'
import { VALIDATION_ERROR_BODY } from '../support/http-test-utils'

const path = '/v1/occurrences/hashes'
const { app, get } = createCatalogApp({
  occurrences: [...OCCURRENCES, { ...OCCURRENCES[0], year: 2024, hash: 'hash-bd-2024' }],
})

describe('occurrence hashes route', () => {
  registerCatalogAuthGuard(app, [`${path}?ids=587177`])

  it('returns only the hash fields for each matched ID and year', async () => {
    const { status, contentType, body } = await get(`${path}?ids=587179,999999,587177,587177`)

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual([
      { occurrenceId: 587177, year: 2025, hash: 'hash-bd-2025' },
      { occurrenceId: 587177, year: 2024, hash: 'hash-bd-2024' },
      { occurrenceId: 587179, year: 2025, hash: 'hash-comp-2025' },
    ])
  })

  it('returns an empty list when no IDs match', async () => {
    const { status, body } = await get(`${path}?ids=999999`)

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('returns an empty list for an explicit empty batch', async () => {
    const { status, body } = await get(`${path}?ids=`)

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  for (const query of ['', '?ids=587177,abc', '?ids=587177,,587179', '?ids=2147483648']) {
    it(`rejects an invalid query (${query || 'missing ids'}) with 422`, async () => {
      const { status, body } = await get(`${path}${query}`)

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
    })
  }
})
