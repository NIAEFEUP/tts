import { describe, expect, it } from 'bun:test'

import { createEnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type { FillEnrollmentsResult } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'

const latest: ScheduleEnrollment[] = [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]

const noopLog = { warn: () => {} }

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
        hasSyncedEnrollments: async () => false,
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
        hasSyncedEnrollments: async () => true,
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
        hasSyncedEnrollments: async () => false,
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
        hasSyncedEnrollments: async () => false,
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
        hasSyncedEnrollments: async () => false,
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
        hasSyncedEnrollments: async () => false,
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
        hasSyncedEnrollments: async () => false,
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
        hasSyncedEnrollments: async () => initialized,
        fillForUserIfEmpty: async () => ({ kind: 'filled', written: 1 }),
      },
      log: noopLog,
    })

    const first = ensure('202012345')
    while (fetches === 0) await Promise.resolve()

    // A manual refresh completed while the older auto-fill was still fetching.
    initialized = true
    await expect(ensure('202012345')).resolves.toEqual({ kind: 'initialized' })

    release()
    await first
    expect(fetches).toBe(1)
  })
})
