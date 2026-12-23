import { describe, expect, it } from 'bun:test'

import { createRefreshSchedule } from '@/application/use-cases/schedule/refresh-schedule'
import type { ReplaceEnrollmentsResult } from '@/domain/ports/enrollment.repository'
import type { ScheduleEnrollment, ScheduleSync } from '@/domain/ports/schedule-sync'
import type { SyncStudentCourseMetadataResult } from '@/application/use-cases/students/sync-student-course-metadata'

import { expectRejects } from '../../support/promise-assertions'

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

    expect(await refresh('202012345')).toEqual({ kind: 'ok', enrollmentCount: 1 })
    expect(replacedWith).toEqual(latest)
  })

  it('passes unmatched classes through instead of reporting a successful count', async () => {
    const missing: ReplaceEnrollmentsResult = { kind: 'missing-classes', missing: latest }

    const refresh = createRefreshSchedule({
      sync: { fetchEnrollments: async () => latest },
      enrollments: { replaceForUser: async () => missing },
    })

    expect(await refresh('202012345')).toEqual(missing)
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

    await expectRejects(refresh('202012345'), 'Sigarra is down')
    expect(replaceCalls).toBe(0)
  })

  it('refreshes course metadata after a successful enrollment replacement', async () => {
    const calls: string[] = []
    const refresh = createRefreshSchedule({
      sync: { fetchEnrollments: async () => latest },
      enrollments: {
        replaceForUser: async () => {
          calls.push('enrollments')
          return { kind: 'replaced', written: 1 }
        },
      },
      metadata: async (userId) => {
        calls.push(`metadata:${userId}`)
        return { kind: 'synced', written: 1, unmatched: [] }
      },
    })

    expect(await refresh('202012345')).toEqual({ kind: 'ok', enrollmentCount: 1 })
    expect(calls).toEqual(['enrollments', 'metadata:202012345'])
  })

  it('keeps the refresh successful and logs when the metadata refresh fails', async () => {
    const warnings: unknown[][] = []
    const refresh = createRefreshSchedule({
      sync: { fetchEnrollments: async () => latest },
      enrollments: { replaceForUser: async () => ({ kind: 'replaced', written: 1 }) },
      metadata: async (): Promise<SyncStudentCourseMetadataResult> => {
        throw new Error('profile is down')
      },
      log: { warn: (...args: unknown[]) => warnings.push(args) },
    })

    expect(await refresh('202012345')).toEqual({ kind: 'ok', enrollmentCount: 1 })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.map(String).join(' ')).toContain('profile is down')
  })

  it('does not refresh course metadata when the enrollment replacement is rejected', async () => {
    let metadataCalls = 0
    const refresh = createRefreshSchedule({
      sync: { fetchEnrollments: async () => latest },
      enrollments: {
        replaceForUser: async () => ({ kind: 'missing-classes', missing: latest }),
      },
      metadata: async () => {
        metadataCalls++
        return { kind: 'synced', written: 0, unmatched: [] }
      },
    })

    expect(await refresh('202012345')).toEqual({ kind: 'missing-classes', missing: latest })
    expect(metadataCalls).toBe(0)
  })

  it('bounds the metadata step so a slow profile does not hang the saved refresh response', async () => {
    const warnings: unknown[][] = []
    const refresh = createRefreshSchedule({
      sync: { fetchEnrollments: async () => latest },
      enrollments: { replaceForUser: async () => ({ kind: 'replaced', written: 1 }) },
      metadata: () => new Promise(() => {}),
      metadataTimeoutMs: 5,
      log: { warn: (...args: unknown[]) => warnings.push(args) },
    })

    expect(await refresh('202012345')).toEqual({ kind: 'ok', enrollmentCount: 1 })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.map(String).join(' ')).toContain('may still finish and update the cache')
  })
})
