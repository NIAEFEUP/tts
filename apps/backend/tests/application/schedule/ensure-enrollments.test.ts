import { describe, expect, it } from 'bun:test'

import { createEnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type {
  EnrollmentSyncState,
  FillEnrollmentsResult,
  RefreshEnrollmentsResult,
} from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'

const latest: ScheduleEnrollment[] = [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]

const noopLog = { warn: () => {} }

const unsynced = {
  getSyncState: async (): Promise<EnrollmentSyncState> => ({ initialized: false, syncedAt: null }),
  refreshForUser: async (): Promise<RefreshEnrollmentsResult> => {
    throw new Error('a first visit must not refresh')
  },
}

const NOW = Date.UTC(2026, 1, 1, 12)
const minutesAgo = (minutes: number) => NOW - minutes * 60_000

/** An `ensure` with a 60 minute TTL over one initialized student. */
function createTtlHarness({
  state = { initialized: true, syncedAt: minutesAgo(61) },
  fetchEnrollments = async () => latest,
  refreshResult = () => ({ kind: 'replaced', written: 1 }),
  staleRefreshWaitMs,
  now = () => NOW,
}: {
  state?: EnrollmentSyncState | null
  fetchEnrollments?: () => Promise<ScheduleEnrollment[]>
  refreshResult?: () => RefreshEnrollmentsResult
  staleRefreshWaitMs?: number
  now?: () => number
} = {}) {
  let current = state
  let fetches = 0
  const refreshes: Array<{ enrollments: ScheduleEnrollment[]; expectedSyncedAt: number | null }> = []
  const warnings: string[] = []

  const ensure = createEnsureEnrollments({
    sync: {
      fetchEnrollments: () => {
        fetches++
        return fetchEnrollments()
      },
    },
    enrollments: {
      getSyncState: async () => current,
      fillForUserIfEmpty: async () => {
        throw new Error('an initialized student must not be backfilled')
      },
      refreshForUser: async (_userId, enrollments, expectedSyncedAt) => {
        refreshes.push({ enrollments, expectedSyncedAt })
        const result = refreshResult()
        if (result.kind === 'replaced') current = { initialized: true, syncedAt: NOW }
        return result
      },
    },
    ttlMinutes: 60,
    staleRefreshWaitMs,
    now,
    log: { warn: (message) => warnings.push(message) },
  })

  return { ensure, refreshes, warnings, fetches: () => fetches }
}

describe('ensure enrollments use case', () => {
  it('syncs and saves enrollments when the student has none yet', async () => {
    let fetches = 0
    const filled: Array<{ userId: string; enrollments: ScheduleEnrollment[] }> = []

    const ensure = createEnsureEnrollments({
      sync: {
        fetchEnrollments: async (userId) => {
          expect(userId).toBe('202012345')
          fetches++
          return latest
        },
      },
      enrollments: {
        ...unsynced,
        fillForUserIfEmpty: async (userId, enrollments) => {
          filled.push({ userId, enrollments })
          return { kind: 'filled', written: 1 }
        },
      },
      log: noopLog,
    })

    await ensure('202012345')

    expect(fetches).toBe(1)
    expect(filled).toEqual([{ userId: '202012345', enrollments: latest }])
  })

  it('does not fetch when the student is already initialized, even with zero rows', async () => {
    let fetches = 0
    let fills = 0

    const ensure = createEnsureEnrollments({
      sync: {
        fetchEnrollments: async () => {
          fetches++
          return latest
        },
      },
      enrollments: {
        ...unsynced,
        getSyncState: async () => ({ initialized: true, syncedAt: null }),
        fillForUserIfEmpty: async () => {
          fills++
          return { kind: 'filled', written: 1 }
        },
      },
      log: noopLog,
    })

    await ensure('202012345')

    expect(fetches).toBe(0)
    expect(fills).toBe(0)
  })

  it('keeps serving when Sigarra fails and writes nothing', async () => {
    let fills = 0
    const warnings: string[] = []

    const ensure = createEnsureEnrollments({
      sync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
      enrollments: {
        ...unsynced,
        fillForUserIfEmpty: async () => {
          fills++
          return { kind: 'filled', written: 1 }
        },
      },
      log: { warn: (message) => warnings.push(message) },
    })

    await ensure('202012345')

    expect(fills).toBe(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Sigarra is down')
  })

  it('records an empty Sigarra answer as an initialized empty schedule without writing rows', async () => {
    const filled: Array<{ userId: string; enrollments: ScheduleEnrollment[] }> = []

    const ensure = createEnsureEnrollments({
      sync: { fetchEnrollments: async () => [] },
      enrollments: {
        ...unsynced,
        fillForUserIfEmpty: async (userId, enrollments) => {
          filled.push({ userId, enrollments })
          return { kind: 'filled', written: 0 }
        },
      },
      log: noopLog,
    })

    await ensure('202012345')

    expect(filled).toEqual([{ userId: '202012345', enrollments: [] }])
  })

  it('does nothing when the student became initialized while the fetch was in flight', async () => {
    const warnings: string[] = []

    const ensure = createEnsureEnrollments({
      sync: { fetchEnrollments: async () => latest },
      enrollments: {
        ...unsynced,
        fillForUserIfEmpty: async () => ({ kind: 'skipped' }),
      },
      log: { warn: (message) => warnings.push(message) },
    })

    await ensure('202012345')

    expect(warnings).toEqual([])
  })

  it('logs when a fetched class is missing from the local catalog', async () => {
    const warnings: string[] = []
    const missing: FillEnrollmentsResult = { kind: 'missing-classes', missing: latest }

    const ensure = createEnsureEnrollments({
      sync: { fetchEnrollments: async () => latest },
      enrollments: {
        ...unsynced,
        fillForUserIfEmpty: async () => missing,
      },
      log: { warn: (message) => warnings.push(message) },
    })

    await ensure('202012345')

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('missing from the catalog')
  })

  it('collapses concurrent calls for the same student into one fetch', async () => {
    let fetches = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    const ensure = createEnsureEnrollments({
      sync: {
        fetchEnrollments: async () => {
          fetches++
          await gate
          return latest
        },
      },
      enrollments: {
        ...unsynced,
        fillForUserIfEmpty: async () => ({ kind: 'filled', written: 1 }),
      },
      log: noopLog,
    })

    const first = ensure('202012345')
    const second = ensure('202012345')
    release()
    await Promise.all([first, second])

    expect(fetches).toBe(1)
  })

  it('does not wait for an older pending fetch once the student is initialized', async () => {
    let initialized = false
    let fetches = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    const ensure = createEnsureEnrollments({
      sync: {
        fetchEnrollments: async () => {
          fetches++
          await gate
          return latest
        },
      },
      enrollments: {
        ...unsynced,
        getSyncState: async () => ({ initialized, syncedAt: null }),
        fillForUserIfEmpty: async () => ({ kind: 'filled', written: 1 }),
      },
      log: noopLog,
    })

    const first = ensure('202012345')
    while (fetches === 0) await Promise.resolve()

    // A manual refresh completed while the older auto-fill was still fetching.
    initialized = true
    expect(await ensure('202012345')).toEqual({ kind: 'initialized' })

    release()
    await first
    expect(fetches).toBe(1)
  })

  describe('with a TTL', () => {
    it('does not call Sigarra while the schedule is within the TTL', async () => {
      const { ensure, fetches } = createTtlHarness({ state: { initialized: true, syncedAt: minutesAgo(59) } })

      expect(await ensure('202012345')).toEqual({ kind: 'initialized' })
      expect(fetches()).toBe(0)
    })

    it('refreshes a stale schedule once, then serves it from the database', async () => {
      const { ensure, refreshes, fetches } = createTtlHarness()

      await ensure('202012345')
      await ensure('202012345')

      expect(fetches()).toBe(1)
      expect(refreshes).toEqual([{ enrollments: latest, expectedSyncedAt: minutesAgo(61) }])
    })

    it('refreshes saved rows that have no marker', async () => {
      const { ensure, refreshes } = createTtlHarness({ state: { initialized: true, syncedAt: null } })

      await ensure('202012345')

      expect(refreshes).toEqual([{ enrollments: latest, expectedSyncedAt: null }])
    })

    it('does nothing for an unknown user', async () => {
      const { ensure, fetches } = createTtlHarness({ state: null })

      expect(await ensure('202012345')).toEqual({ kind: 'initialized' })
      expect(fetches()).toBe(0)
    })

    it('writes nothing when Sigarra fails and retries on the next read', async () => {
      let down = true
      const { ensure, refreshes, warnings, fetches } = createTtlHarness({
        fetchEnrollments: async () => {
          if (down) throw new Error('Sigarra is down')
          return latest
        },
      })

      expect((await ensure('202012345')).kind).toBe('failed')
      expect(refreshes).toEqual([])
      expect(warnings[0]).toContain('Sigarra is down')

      down = false
      await ensure('202012345')
      expect(fetches()).toBe(2)
      expect(refreshes).toHaveLength(1)
    })

    it('retries on the next read when a class is missing from the catalog', async () => {
      const { ensure, warnings, fetches } = createTtlHarness({
        refreshResult: () => ({ kind: 'missing-classes', missing: latest }),
      })

      expect(await ensure('202012345')).toEqual({ kind: 'missing-classes', missing: latest })
      await ensure('202012345')

      expect(fetches()).toBe(2)
      expect(warnings[0]).toContain('missing from the catalog')
    })

    it('shares one fetch between concurrent reads', async () => {
      const { ensure, refreshes, fetches } = createTtlHarness()

      await Promise.all([ensure('202012345'), ensure('202012345')])

      expect(fetches()).toBe(1)
      expect(refreshes).toHaveLength(1)
    })

    it('stops waiting for a slow Sigarra but still saves the result', async () => {
      let release: (enrollments: ScheduleEnrollment[]) => void = () => {}
      const gate = new Promise<ScheduleEnrollment[]>((resolve) => {
        release = resolve
      })
      const { ensure, refreshes, fetches } = createTtlHarness({
        fetchEnrollments: () => gate,
        staleRefreshWaitMs: 1,
      })

      expect(await ensure('202012345')).toEqual({ kind: 'initialized' })
      expect(refreshes).toEqual([])

      release(latest)
      while (refreshes.length === 0) await new Promise((resolve) => setTimeout(resolve, 1))
      expect(fetches()).toBe(1)
    })

    it('answers right away once the pending refresh has passed the wait limit', async () => {
      let clock = NOW
      let release: (enrollments: ScheduleEnrollment[]) => void = () => {}
      const gate = new Promise<ScheduleEnrollment[]>((resolve) => {
        release = resolve
      })
      const { ensure, fetches } = createTtlHarness({
        fetchEnrollments: () => gate,
        staleRefreshWaitMs: 60_000,
        now: () => clock,
      })

      const first = ensure('202012345')
      while (fetches() === 0) await Promise.resolve()

      // With a full new wait this read would outlast the test timeout.
      clock += 60_000
      expect(await ensure('202012345')).toEqual({ kind: 'initialized' })
      expect(fetches()).toBe(1)

      release(latest)
      await first
    })
  })
})
