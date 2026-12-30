import { describe, expect, it } from 'bun:test'

import type { OccurrenceWithUnit } from '@/domain/ports/occurrence.repository'

import { TEST_USER } from '../support/auth-test-utils'
import { UNAUTHORIZED_BODY } from '../support/catalog-test-utils'
import { createFakeEnrollmentSync, createUsersApp } from '../support/user-test-utils'

const PATH = '/v1/users/me/eligible-occurrences'

const occurrences: OccurrenceWithUnit[] = [
  {
    id: 12345,
    courseUnitId: 42,
    courseId: 22841,
    year: 2025,
    semester: 1,
    ects: 6,
    url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345',
    hash: 'occurrence-hash',
    acronym: 'BD',
    name: 'Bases de Dados',
    courseUnitYear: 2,
  },
]

describe('eligible occurrences routes', () => {
  let queriedUserId: string | null = null

  const { get } = createUsersApp(undefined, {
    async findByUserId(userId) {
      queriedUserId = userId
      return occurrences
    },
  })

  it('returns the authenticated student eligible occurrences', async () => {
    const { status, body } = await get(PATH)

    expect(status).toBe(200)
    expect(body).toEqual(occurrences)
    expect(queriedUserId).toBe(TEST_USER.id)
  })

  it('returns an empty list when the student has no enrollments', async () => {
    const { get: getEmpty } = createUsersApp(undefined, { findByUserId: async () => [] })
    const { status, body } = await getEmpty(PATH)

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('syncs enrollments on first visit and collapses the parallel schedule request into one fetch', async () => {
    let synced = false
    let fetches = 0
    // Enrollment reads stay empty on purpose: the one-fetch assertion below
    // proves the parallel requests share the pending sync, not cached rows.
    const { repository, fills } = createFakeEnrollmentSync({
      onFill: () => {
        synced = true
      },
    })
    const { get: getFirstVisit } = createUsersApp(
      repository,
      { findByUserId: async () => (synced ? occurrences : []) },
      undefined,
      undefined,
      {
        fetchEnrollments: async () => {
          fetches++
          return [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]
        },
      },
    )

    const [scheduleResponse, eligibleResponse] = await Promise.all([
      getFirstVisit('/v1/users/me/schedule'),
      getFirstVisit(PATH),
    ])

    expect(fetches).toBe(1)
    expect(fills).toHaveLength(1)
    expect(synced).toBe(true)
    expect(scheduleResponse.status).toBe(200)
    expect(eligibleResponse.status).toBe(200)
    expect(eligibleResponse.body).toEqual(occurrences)
  })

  it('refreshes a stale schedule and shares the fetch with the parallel schedule request', async () => {
    let fetches = 0
    let refreshed = false
    const { repository, refreshes } = createFakeEnrollmentSync({
      hasSynced: () => true,
      syncedAt: () => (refreshed ? Date.now() : 0),
      onRefresh: () => {
        refreshed = true
      },
    })
    const { get: getStale } = createUsersApp(
      repository,
      { findByUserId: async () => (refreshed ? occurrences : []) },
      undefined,
      undefined,
      {
        fetchEnrollments: async () => {
          fetches++
          return [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]
        },
      },
    )

    const [scheduleResponse, eligibleResponse] = await Promise.all([getStale('/v1/users/me/schedule'), getStale(PATH)])

    expect(fetches).toBe(1)
    expect(refreshes).toHaveLength(1)
    expect(scheduleResponse.status).toBe(200)
    expect(eligibleResponse.body).toEqual(occurrences)
  })

  it('does not backfill on a cross-site top-level navigation', async () => {
    let fetches = 0
    const { repository, fills } = createFakeEnrollmentSync()
    const { get: getNavigation } = createUsersApp(
      repository,
      { findByUserId: async () => occurrences },
      undefined,
      undefined,
      {
        fetchEnrollments: async () => {
          fetches++
          return [{ occurrenceId: 12345, occurrenceYear: 2026, className: '1LEIC01' }]
        },
      },
    )

    const { status, body } = await getNavigation(PATH, {
      headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
    })

    expect(status).toBe(200)
    expect(body).toEqual(occurrences)
    expect(fetches).toBe(0)
    expect(fills).toEqual([])
  })

  it('requires a valid session cookie', async () => {
    for (const cookie of [null, 'session=invalid-session']) {
      const { status, body } = await get(PATH, { cookie })

      expect(status).toBe(401)
      expect(body).toEqual(UNAUTHORIZED_BODY)
    }
  })
})
