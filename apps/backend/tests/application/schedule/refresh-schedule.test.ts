import { describe, expect, it } from 'bun:test'

import { createRefreshSchedule } from '@/application/use-cases/schedule/refresh-schedule'
import type { ReplaceEnrollmentsResult } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'

const latest: ScheduleEnrollment[] = [{ occurrenceId: 12345, occurrenceYear: 2025, className: '1LEIC01' }]

describe('refresh schedule use case', () => {
  it('reports the rows written, not the assignments fetched', async () => {
    let replacedWith: ScheduleEnrollment[] | undefined

    const refresh = createRefreshSchedule({
      sync: { fetchEnrollments: async () => latest },
      enrollments: {
        replaceForUser: async (_userId, enrollments) => {
          replacedWith = enrollments
          return { kind: 'replaced', written: 1 }
        },
      },
    })

    await expect(refresh('202012345')).resolves.toEqual({ kind: 'ok', enrollmentCount: 1 })
    expect(replacedWith).toEqual(latest)
  })

  it('passes unmatched classes through instead of reporting a successful count', async () => {
    const missing: ReplaceEnrollmentsResult = { kind: 'missing-classes', missing: latest }

    const refresh = createRefreshSchedule({
      sync: { fetchEnrollments: async () => latest },
      enrollments: { replaceForUser: async () => missing },
    })

    await expect(refresh('202012345')).resolves.toEqual(missing)
  })

  it('never replaces anything when the Sigarra fetch fails', async () => {
    let replaceCalls = 0

    const sync: ScheduleSync = {
      fetchEnrollments: async () => {
        throw new Error('Sigarra is down')
      },
    }
    const refresh = createRefreshSchedule({
      sync,
      enrollments: {
        replaceForUser: async () => {
          replaceCalls++
          return { kind: 'replaced', written: 1 }
        },
      },
    })

    await expect(refresh('202012345')).rejects.toThrow('Sigarra is down')
    expect(replaceCalls).toBe(0)
  })
})
