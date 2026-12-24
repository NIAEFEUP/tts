import { describe, expect, it } from 'bun:test'

import { createCatalogApp, createFakeSettingsRepository } from '../support/catalog-test-utils'

describe('config routes', () => {
  it('returns the stored active term without a session', async () => {
    const settingsRepository = createFakeSettingsRepository({ activeTerm: { year: 2026, semester: 2 } })
    const { get } = createCatalogApp({ settingsRepository })

    const { status, contentType, body } = await get('/v1/config', { authenticated: false })

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual({ activeTerm: { year: 2026, semester: 2 } })
  })

  it('reflects a term changed in the repository on the next request', async () => {
    const settingsRepository = createFakeSettingsRepository({ activeTerm: { year: 2025, semester: 1 } })
    const { get } = createCatalogApp({ settingsRepository })

    await settingsRepository.upsert({
      key: 'activeTerm',
      value: JSON.stringify({ year: 2026, semester: 1 }),
      updatedBy: 'up202000001',
    })

    const { status, body } = await get('/v1/config', { authenticated: false })

    expect(status).toBe(200)
    expect(body).toEqual({ activeTerm: { year: 2026, semester: 1 } })
  })
})
