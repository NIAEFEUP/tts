import { describe, expect, it } from 'bun:test'

import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { ActiveTerm } from '@/domain/value-objects/active-term'
import { createScheduleSync } from '@/main'

const fakeSync = (): ScheduleSync => ({ fetchEnrollments: async () => [] })
const activeTerm = async (): Promise<ActiveTerm> => ({ year: 2025, semester: 1 })

describe('createScheduleSync', () => {
  it('prefers an explicitly injected sync', () => {
    const injected = fakeSync()
    const selected = createScheduleSync(
      { username: '202207150', password: 'secret' },
      activeTerm,
      injected,
      fakeSync,
      fakeSync,
    )

    expect(selected).toBe(injected)
  })

  it('uses the real sync when both credentials are set', () => {
    const real = fakeSync()
    const selected = createScheduleSync(
      { username: '202207150', password: 'secret' },
      activeTerm,
      undefined,
      () => real,
      fakeSync,
    )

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
      const selected = createScheduleSync(credentials, activeTerm, undefined, fakeSync, () => stub)

      expect(selected).toBe(stub)
    }
  })
})
