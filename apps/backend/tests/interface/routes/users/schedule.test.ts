import { describe, expect, it } from 'bun:test'

import type { StudentEnrollment } from '@/domain/ports/enrollment.repository'

import { TEST_USER } from '../support/auth-test-utils'
import { UNAUTHORIZED_BODY } from '../support/catalog-test-utils'
import { createFakeEnrollmentSync, createUsersApp } from '../support/user-test-utils'

const slot = (id: number, dayOfWeek: number, startMinute: number) => ({
  id,
  lessonType: 'TP',
  dayOfWeek,
  startMinute,
  durationMin: 120,
  location: null,
  professors: [],
})

// slots deliberately out of order: the use case has to sort them
const enrollments: StudentEnrollment[] = [
  {
    occurrence: {
      id: 12345,
      year: 2025,
      semester: 1,
      url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345',
      courseUnit: { id: 42, acronym: 'BD', name: 'Bases de Dados' },
    },
    class: {
      id: 678,
      name: '1LEIC01',
      vacancies: 25,
      slots: [slot(1, 2, 600), slot(2, 3, 540), slot(3, 2, 540)],
    },
  },
]

let queriedUserId: string | null = null
const { get } = createUsersApp({
  async findByUserId(userId) {
    queriedUserId = userId
    return enrollments
  },
})

describe('schedule routes', () => {
  it('returns the authenticated student schedule', async () => {
    const { status, contentType, body } = await get('/v1/users/me/schedule')
    const entries = body as Array<Record<string, unknown>>

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(queriedUserId).toBe(TEST_USER.id)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      classId: 678,
      className: '1LEIC01',
      occurrence: {
        id: 12345,
        year: 2025,
        url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345',
      },
    })
  })

  it('orders slots by day of the week, then start time', async () => {
    const { body } = await get('/v1/users/me/schedule')
    const entries = body as Array<{ slots: Array<{ id: number }> }>

    // (day 2, 540) → (day 2, 600) → (day 3, 540)
    expect(entries[0]?.slots.map((s) => s.id)).toEqual([3, 1, 2])
  })

  it('answers an empty list when the student has no enrollments', async () => {
    const { get: getEmpty } = createUsersApp({ findByUserId: async () => [] })
    const { status, body } = await getEmpty('/v1/users/me/schedule')

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('syncs from Sigarra on first visit when the student has no stored enrollments yet', async () => {
    let synced = false
    let fetches = 0
    const { repository, fills } = createFakeEnrollmentSync({
      read: () => (synced ? enrollments : []),
      onFill: () => {
        synced = true
      },
    })
    const { get: getFirstVisit } = createUsersApp(repository, undefined, undefined, undefined, {
      fetchEnrollments: async (userId) => {
        expect(userId).toBe(TEST_USER.id)
        fetches++
        return [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]
      },
    })

    const { status, body } = await getFirstVisit('/v1/users/me/schedule', {
      headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' },
    })

    expect(status).toBe(200)
    expect(fetches).toBe(1)
    expect(fills).toEqual([
      {
        userId: TEST_USER.id,
        enrollments: [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }],
      },
    ])
    expect(body).toEqual(expect.arrayContaining([expect.objectContaining({ classId: 678, className: '1LEIC01' })]))
  })

  it('does not hit Sigarra when the student already has stored enrollments', async () => {
    let fetches = 0
    const { get: getExisting } = createUsersApp(
      { findByUserId: async () => enrollments },
      undefined,
      undefined,
      undefined,
      {
        fetchEnrollments: async () => {
          fetches++
          return []
        },
      },
    )

    const { status, body } = await getExisting('/v1/users/me/schedule')

    expect(status).toBe(200)
    expect(fetches).toBe(0)
    expect((body as unknown[]).length).toBe(1)
  })

  it('does not sync a student whose marker is stamped even if the schedule is empty', async () => {
    let fetches = 0
    const { repository, fills } = createFakeEnrollmentSync({
      read: () => [],
      hasSynced: () => true,
    })
    const { get: getSyncedEmpty } = createUsersApp(repository, undefined, undefined, undefined, {
      fetchEnrollments: async () => {
        fetches++
        return [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]
      },
    })

    const { status, body } = await getSyncedEmpty('/v1/users/me/schedule')

    expect(status).toBe(200)
    expect(body).toEqual([])
    expect(fetches).toBe(0)
    expect(fills).toEqual([])
  })

  // https://github.com/NIAEFEUP/tts/issues/1174
  it('regression #1174: refreshes a stale schedule before answering', async () => {
    let refreshed = false
    const moved = [{ ...enrollments[0]!, class: { ...enrollments[0]!.class, id: 679, name: '1LEIC02' } }]
    const { repository, fills, refreshes } = createFakeEnrollmentSync({
      read: () => (refreshed ? moved : enrollments),
      syncedAt: () => (refreshed ? Date.now() : Date.now() - 24 * 60 * 60_000),
      onRefresh: () => {
        refreshed = true
      },
    })
    const latest = [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC02' }]
    const { get: getStale } = createUsersApp(repository, undefined, undefined, undefined, {
      fetchEnrollments: async () => latest,
    })

    const { status, body } = await getStale('/v1/users/me/schedule')

    expect(status).toBe(200)
    expect((body as Array<{ className: string }>).map((entry) => entry.className)).toEqual(['1LEIC02'])
    expect(refreshes).toEqual([{ userId: TEST_USER.id, enrollments: latest }])
    expect(fills).toEqual([])
  })

  it('serves the saved rows when refreshing a stale schedule fails', async () => {
    const { repository, refreshes } = createFakeEnrollmentSync({ read: () => enrollments, syncedAt: () => 0 })
    const { get: getStale } = createUsersApp(repository, undefined, undefined, undefined, {
      fetchEnrollments: async () => {
        throw new Error('Sigarra is down')
      },
    })

    const { status, body } = await getStale('/v1/users/me/schedule')

    expect(status).toBe(200)
    expect(body).toEqual([expect.objectContaining({ classId: 678 })])
    expect(refreshes).toEqual([])
  })

  it('does not refresh a stale schedule on a cross-site top-level navigation', async () => {
    let fetches = 0
    const { repository, refreshes } = createFakeEnrollmentSync({ read: () => enrollments, syncedAt: () => 0 })
    const { get: getNavigation } = createUsersApp(repository, undefined, undefined, undefined, {
      fetchEnrollments: async () => {
        fetches++
        return []
      },
    })

    const { status } = await getNavigation('/v1/users/me/schedule', {
      headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
    })

    expect(status).toBe(200)
    expect(fetches).toBe(0)
    expect(refreshes).toEqual([])
  })

  it('does not backfill on a cross-site top-level navigation', async () => {
    let fetches = 0
    const { repository, fills } = createFakeEnrollmentSync()
    const { get: getNavigation } = createUsersApp(repository, undefined, undefined, undefined, {
      fetchEnrollments: async () => {
        fetches++
        return [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]
      },
    })

    const { status, body } = await getNavigation('/v1/users/me/schedule', {
      headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
    })

    expect(status).toBe(200)
    expect(body).toEqual([])
    expect(fetches).toBe(0)
    expect(fills).toEqual([])
  })

  it('answers an empty list instead of failing when the first-visit sync fails', async () => {
    const { repository, fills } = createFakeEnrollmentSync()
    const { get: getFailingSync } = createUsersApp(repository, undefined, undefined, undefined, {
      fetchEnrollments: async () => {
        throw new Error('Sigarra is down')
      },
    })

    const { status, body } = await getFailingSync('/v1/users/me/schedule')

    expect(status).toBe(200)
    expect(body).toEqual([])
    expect(fills).toEqual([])
  })

  it('keeps the enrollment order and serialises locations and professors', async () => {
    const second: StudentEnrollment = {
      occurrence: {
        id: 99,
        year: 2025,
        semester: 1,
        url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=99',
        courseUnit: { id: 7, acronym: 'PROG', name: 'Programação' },
      },
      class: {
        id: 700,
        name: '1LEIC02',
        vacancies: null,
        slots: [{ ...slot(10, 1, 480), location: 'B201', professors: [{ id: 5, acronym: 'JP', name: 'João Pinto' }] }],
      },
    }
    const { get: getTwo } = createUsersApp({ findByUserId: async () => [...enrollments, second] })
    const { status, body } = await getTwo('/v1/users/me/schedule')
    const entries = body as Array<{ classId: number; occurrence: unknown; slots: Array<Record<string, unknown>> }>

    expect(status).toBe(200)
    expect(entries.map((entry) => entry.classId)).toEqual([678, 700])
    expect(entries[1]?.occurrence).toMatchObject({
      id: 99,
      year: 2025,
      url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=99',
    })
    expect(entries[1]?.slots[0]).toMatchObject({
      location: 'B201',
      professors: [{ id: 5, acronym: 'JP', name: 'João Pinto' }],
    })
  })

  it('rejects an anonymous caller with a 401 unauthorized', async () => {
    const { status, body } = await get('/v1/users/me/schedule', { cookie: null })

    expect(status).toBe(401)
    expect(body).toEqual(UNAUTHORIZED_BODY)
  })

  it('rejects an unrecognised session cookie with a 401', async () => {
    const { status, body } = await get('/v1/users/me/schedule', { cookie: 'session=forged' })

    expect(status).toBe(401)
    expect(body).toEqual(UNAUTHORIZED_BODY)
  })
})
