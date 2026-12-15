import { describe, expect, it } from 'bun:test'

import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import { createScheduleSync } from '@/main'

const fakeSync = (): ScheduleSync => ({ fetchEnrollments: async () => [] })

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
