import { describe, expect, it } from 'bun:test'

import type { EnsureOccurrenceClasses } from '@/application/use-cases/catalog/ensure-occurrence-classes'
import { createClassesRefresh } from '@/main'

const fakeClassesRefresh = (): EnsureOccurrenceClasses => async () => ({ status: 'missing' })

describe('createClassesRefresh', () => {
  it('prefers an explicitly injected refresh', () => {
    const injected = fakeClassesRefresh()
    const selected = createClassesRefresh({ username: '202207150', password: 'secret' }, injected, fakeClassesRefresh)

    expect(selected).toBe(injected)
  })

  it('builds the real refresh only when both credentials are set', () => {
    const real = fakeClassesRefresh()
    const selected = createClassesRefresh({ username: '202207150', password: 'secret' }, undefined, () => real)

    expect(selected).toBe(real)
  })

  it('returns undefined without credentials so the route serves the database only', () => {
    const missing = [
      { username: '', password: 'secret' },
      { username: '202207150', password: '' },
      { username: '', password: '' },
    ]

    for (const credentials of missing) {
      const selected = createClassesRefresh(credentials, undefined, fakeClassesRefresh)

      expect(selected).toBeUndefined()
    }
  })
})
