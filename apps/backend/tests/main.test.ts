import { describe, expect, it } from 'bun:test'

import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { EnsureOccurrenceClasses } from '@/application/use-cases/catalog/ensure-occurrence-classes'
import { createClassesRefresh, createScheduleSync } from '@/main'

const fakeSync = (): ScheduleSync => ({ fetchEnrollments: async () => [] })
const fakeClassesRefresh = (): EnsureOccurrenceClasses => async () => ({ status: 'missing' })

describe('createScheduleSync', () => {
  it('prefers an explicitly injected sync', () => {
    const injected = fakeSync()
    const selected = createScheduleSync({ username: '202207150', password: 'secret' }, injected, fakeSync, fakeSync)

    expect(selected).toBe(injected)
  })

  it('uses the real sync when both credentials are set', () => {
    const real = fakeSync()
    const selected = createScheduleSync({ username: '202207150', password: 'secret' }, undefined, () => real, fakeSync)

    expect(selected).toBe(real)
  })

  it('uses the unconfigured sync when either credential is missing', () => {
    const stub = fakeSync()
    const missing = [
      { username: '', password: 'secret' },
      { username: '202207150', password: '' },
      { username: '', password: '' },
    ]

    for (const credentials of missing) {
      const selected = createScheduleSync(credentials, undefined, fakeSync, () => stub)

      expect(selected).toBe(stub)
    }
  })
})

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
