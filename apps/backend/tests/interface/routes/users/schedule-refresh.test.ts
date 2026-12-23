import { describe, expect, it } from 'bun:test'

import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'
import { TEST_USER } from '../support/auth-test-utils'
import { COURSES, UNAUTHORIZED_BODY, createFakeCourseRepository } from '../support/catalog-test-utils'
import { request } from '../support/http-test-utils'
import { createFakeStudentCourseMetadata } from '../support/student-test-utils'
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

  it('populates the student course metadata cache from the Sigarra profile', async () => {
    const requestedNmecs: string[] = []
    const metadata = createFakeStudentCourseMetadata([{ nmec: TEST_USER.id, courseId: 99999, festId: 1 }])
    const { put } = createScheduleRefreshApp({
      sync: { fetchEnrollments: async () => latest },
      enrollments: createFakeEnrollmentReplacer({ kind: 'replaced', written: 1 }).repository,
      metadataSource: {
        fetchCourses: async (nmec) => {
          requestedNmecs.push(nmec)
          return {
            kind: 'ok',
            courses: [
              {
                festId: 123456,
                faculty: 'FEUP',
                courseName: 'Licenciatura em Engenharia Informática e Computação',
              },
            ],
          }
        },
      },
      metadataRepository: metadata,
      courses: createFakeCourseRepository({ courses: COURSES.filter((course) => course.id === 22841) }),
    })

    const response = await put('/v1/users/me/schedule/refresh')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ refreshed: true, enrollmentCount: 1 })
    expect(requestedNmecs).toEqual(['202012345'])
    expect(await metadata.find(TEST_USER.id, 22841)).toEqual({ courseId: 22841, festId: 123456 })
    expect(await metadata.find(TEST_USER.id, 99999)).toBeNull()
  })

  it('serializes overlapping refreshes for the same student across requests', async () => {
    const fetched: number[] = []
    let releaseFirst = () => {}
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const metadata = createFakeStudentCourseMetadata([])
    const { put } = createScheduleRefreshApp({
      sync: { fetchEnrollments: async () => latest },
      enrollments: createFakeEnrollmentReplacer({ kind: 'replaced', written: 1 }).repository,
      metadataSource: {
        fetchCourses: async () => {
          const call = fetched.length + 1
          fetched.push(call)
          if (call === 1) await firstGate
          return {
            kind: 'ok',
            courses: [
              {
                festId: call,
                faculty: 'FEUP',
                courseName: 'Licenciatura em Engenharia Informática e Computação',
              },
            ],
          }
        },
      },
      metadataRepository: metadata,
      courses: createFakeCourseRepository({ courses: COURSES.filter((course) => course.id === 22841) }),
    })

    const first = put('/v1/users/me/schedule/refresh')
    while (fetched.length < 1) await new Promise((resolve) => setTimeout(resolve, 0))

    const second = put('/v1/users/me/schedule/refresh')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fetched).toEqual([1])

    releaseFirst()
    const [firstResponse, secondResponse] = await Promise.all([first, second])

    expect(firstResponse.status).toBe(200)
    expect(secondResponse.status).toBe(200)
    expect(fetched).toEqual([1, 2])
    expect(await metadata.find(TEST_USER.id, 22841)).toEqual({ courseId: 22841, festId: 2 })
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
