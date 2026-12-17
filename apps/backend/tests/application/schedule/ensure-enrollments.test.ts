import { describe, expect, it } from 'bun:test'

import { createEnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type { FillEnrollmentsResult, StudentEnrollment } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'

const latest: ScheduleEnrollment[] = [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]

const noopLog = { warn: () => {} }

describe('ensure enrollments use case', () => {
  it('syncs and saves enrollments when the student has none yet', async () => {
    let fetches = 0
    const replaced: Array<{ userId: string; enrollments: ScheduleEnrollment[] }> = []

    const ensure = createEnsureEnrollments({
      sync: {
        fetchEnrollments: async (userId) => {
          expect(userId).toBe('202012345')
          fetches++
          return latest
        },
      },
      enrollments: {
        findByUserId: async () => [],
        fillForUserIfEmpty: async (userId, enrollments) => {
          replaced.push({ userId, enrollments })
          return { kind: 'filled', written: 1 }
        },
      },
      log: noopLog,
    })

    await ensure('202012345')

    expect(fetches).toBe(1)
    expect(replaced).toEqual([{ userId: '202012345', enrollments: latest }])
  })

  it('does not fetch when the student already has enrollments', async () => {
    let fetches = 0
    let replaces = 0
    const existing = [{ occurrence: {}, class: {} } as unknown as StudentEnrollment]

    const ensure = createEnsureEnrollments({
      sync: {
        fetchEnrollments: async () => {
          fetches++
          return latest
        },
      },
      enrollments: {
        findByUserId: async () => existing,
        fillForUserIfEmpty: async () => {
          replaces++
          return { kind: 'filled', written: 1 }
        },
      },
      log: noopLog,
    })

    await ensure('202012345')

    expect(fetches).toBe(0)
    expect(replaces).toBe(0)
  })

  it('keeps serving when Sigarra fails and writes nothing', async () => {
    let replaces = 0
    const warnings: string[] = []

    const ensure = createEnsureEnrollments({
      sync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
      enrollments: {
        findByUserId: async () => [],
        fillForUserIfEmpty: async () => {
          replaces++
          return { kind: 'filled', written: 1 }
        },
      },
      log: { warn: (message) => warnings.push(message) },
    })

    await ensure('202012345')

    expect(replaces).toBe(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Sigarra is down')
  })

  it('does not write when Sigarra returns no assignments', async () => {
    let replaces = 0

    const ensure = createEnsureEnrollments({
      sync: { fetchEnrollments: async () => [] },
      enrollments: {
        findByUserId: async () => [],
        fillForUserIfEmpty: async () => {
          replaces++
          return { kind: 'filled', written: 0 }
        },
      },
      log: noopLog,
    })

    await ensure('202012345')

    expect(replaces).toBe(0)
  })

  it('does nothing when rows appeared while the fetch was in flight', async () => {
    const warnings: string[] = []

    const ensure = createEnsureEnrollments({
      sync: { fetchEnrollments: async () => latest },
      enrollments: {
        findByUserId: async () => [],
        fillForUserIfEmpty: async () => ({ kind: 'not-empty' }),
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
        findByUserId: async () => [],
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
        findByUserId: async () => [],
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
})
