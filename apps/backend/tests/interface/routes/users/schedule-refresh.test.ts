import { describe, expect, it } from 'bun:test'

import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'
import { TEST_USER } from '../support/auth-test-utils'
import { UNAUTHORIZED_BODY } from '../support/catalog-test-utils'
import { request } from '../support/http-test-utils'
import { createFakeEnrollmentReplacer, createScheduleRefreshApp } from '../support/user-test-utils'

const latest: ScheduleEnrollment[] = [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]

describe('schedule refresh route', () => {
  it('requires a valid session', async () => {
    let fetches = 0
    const { app } = createScheduleRefreshApp({
      sync: {
        fetchEnrollments: async () => {
          fetches++
          return latest
        },
      },
    })

    const response = await request(app, '/v1/users/me/schedule/refresh', {
      method: 'PUT',
      cookie: null,
    })

    expect(response.status).toBe(401)
    expect(response.body).toEqual(UNAUTHORIZED_BODY)
    expect(fetches).toBe(0)
  })

  it('replaces the session user enrollments and reports the rows actually written', async () => {
    const fetchedUserIds: string[] = []
    const { repository, replacements } = createFakeEnrollmentReplacer({ kind: 'replaced', written: 1 })
    const { put } = createScheduleRefreshApp({
      sync: {
        fetchEnrollments: async (userId) => {
          fetchedUserIds.push(userId)
          return latest
        },
      },
      enrollments: repository,
    })

    for (let call = 0; call < 2; call++) {
      const response = await put('/v1/users/me/schedule/refresh')
      expect(response.status).toBe(200)
      expect(response.body).toEqual({ refreshed: true, enrollmentCount: 1 })
    }

    expect(fetchedUserIds).toEqual([TEST_USER.id, TEST_USER.id])
    expect(replacements).toEqual([
      { userId: TEST_USER.id, enrollments: latest },
      { userId: TEST_USER.id, enrollments: latest },
    ])
  })

  it('answers 409 with the missing class when Sigarra returns one the catalog does not know', async () => {
    const { repository, replacements } = createFakeEnrollmentReplacer({
      kind: 'missing-classes',
      missing: latest,
    })
    const { put } = createScheduleRefreshApp({
      sync: { fetchEnrollments: async () => latest },
      enrollments: repository,
    })

    const response = await put('/v1/users/me/schedule/refresh')

    expect(response.status).toBe(409)
    expect(response.body).toMatchObject({ code: 'schedule-classes-not-found' })
    expect((response.body as { error: string }).error).toContain('1LEIC01')
    // The repository owns the "leave the current rows untouched" guarantee;
    // tests/integration/schedule-refresh.repository.test.ts proves it.
    expect(replacements).toEqual([{ userId: TEST_USER.id, enrollments: latest }])
  })
})
