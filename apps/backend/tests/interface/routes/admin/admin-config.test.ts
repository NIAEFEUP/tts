import { describe, expect, it } from 'bun:test'

import type { OccurrenceRepository } from '@/domain/ports/occurrence.repository'
import type { CheckTermSchedules } from '@/application/use-cases/config/check-term-schedules'
import { ADMIN } from '../support/auth-test-utils'
import {
  ACTIVE_TERM,
  FORBIDDEN_BODY,
  VALIDATION_ERROR_BODY,
  createCatalogApp,
  createFakeOccurrenceRepository,
  createFakeSettingsRepository,
  registerAdminGuard,
  registerCatalogAuthGuard,
} from '../support/catalog-test-utils'

const SUPERUSER = { ...ADMIN, role: 'SUPERUSER' } as const

const TERM_PATH = '/v1/admin/config/term'

const PUT_TERM = { method: 'PUT', path: TERM_PATH, body: { year: 2026, semester: 2 } } as const

describe('admin config routes', () => {
  // The README guard suite runs on a signed-in non-admin and asserts 401/403.
  const CHECK_PATH = `${TERM_PATH}/schedules/check`
  const CHECK_BODY = { year: 2026, semester: 2 as const }

  const guarded = createCatalogApp()
  registerCatalogAuthGuard(guarded.app, [TERM_PATH, PUT_TERM, { method: 'POST', path: CHECK_PATH, body: CHECK_BODY }])
  registerAdminGuard(guarded.app, [TERM_PATH, PUT_TERM, { method: 'POST', path: CHECK_PATH, body: CHECK_BODY }])

  it('rejects a signed-in ADMIN on every term config route with 403 forbidden', async () => {
    const { get, put, post } = createCatalogApp({ user: ADMIN })

    for (const response of [
      await get(TERM_PATH),
      await put(TERM_PATH, { body: { year: 2026, semester: 2 } }),
      await post(CHECK_PATH, { body: CHECK_BODY }),
    ]) {
      expect(response.status).toBe(403)
      expect(response.body).toEqual(FORBIDDEN_BODY)
    }
  })

  it('returns the active term with catalog coverage counts', async () => {
    const occurrences: OccurrenceRepository = {
      ...createFakeOccurrenceRepository(),
      async countForTerm(year, semester) {
        return year === ACTIVE_TERM.year && semester === ACTIVE_TERM.semester
          ? { courses: 3, occurrences: 42, classesSynced: 17 }
          : { courses: 2, occurrences: 10, classesSynced: 4 }
      },
    }
    const { get } = createCatalogApp({ user: SUPERUSER, occurrenceRepository: occurrences })

    const { status, body } = await get(TERM_PATH)

    expect(status).toBe(200)
    expect(body).toEqual({
      activeTerm: ACTIVE_TERM,
      catalog: {
        year: ACTIVE_TERM.year,
        semester: ACTIVE_TERM.semester,
        courses: 3,
        occurrences: 42,
        classesSynced: 17,
      },
    })
  })

  it('previews catalog coverage for the requested term without changing the active term', async () => {
    const occurrences: OccurrenceRepository = {
      ...createFakeOccurrenceRepository(),
      async countForTerm(year, semester) {
        return year === 2026 && semester === 2
          ? { courses: 2, occurrences: 10, classesSynced: 4 }
          : { courses: 3, occurrences: 42, classesSynced: 17 }
      },
    }
    const settingsRepository = createFakeSettingsRepository()
    const { get } = createCatalogApp({ user: SUPERUSER, occurrenceRepository: occurrences, settingsRepository })

    const { status, body } = await get(`${TERM_PATH}?year=2026&semester=2`)

    expect(status).toBe(200)
    expect(body).toEqual({
      activeTerm: ACTIVE_TERM,
      catalog: { year: 2026, semester: 2, courses: 2, occurrences: 10, classesSynced: 4 },
    })
    expect(settingsRepository.store.get('activeTerm')?.value).toBe(JSON.stringify(ACTIVE_TERM))
  })

  it('rejects a term preview with only one of year or semester, or an invalid value', async () => {
    const { get } = createCatalogApp({ user: SUPERUSER })
    const partial = await get(`${TERM_PATH}?year=2026`)
    expect(partial.status).toBe(400)
    expect(partial.body).toEqual({ error: 'year and semester must be provided together', code: 'invalid-term-query' })

    const invalid = await get(`${TERM_PATH}?year=2026&semester=3`)
    expect(invalid.status).toBe(422)
    expect(invalid.body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('updates the term, records the admin as updater, and serves it afterwards', async () => {
    const settingsRepository = createFakeSettingsRepository()
    const { get, put } = createCatalogApp({ user: SUPERUSER, settingsRepository })

    const updated = await put(TERM_PATH, { body: { year: 2026, semester: 2 } })

    expect(updated.status).toBe(200)
    expect(updated.body).toEqual({ activeTerm: { year: 2026, semester: 2 } })
    expect(settingsRepository.store.get('activeTerm')).toMatchObject({
      key: 'activeTerm',
      value: JSON.stringify({ year: 2026, semester: 2 }),
      updatedBy: ADMIN.id,
    })

    const fetched = await get(TERM_PATH)
    expect(fetched.status).toBe(200)
    expect(fetched.body).toMatchObject({ activeTerm: { year: 2026, semester: 2 } })
  })

  it('rejects an out-of-range year, a non-integer year, and a semester other than 1 or 2', async () => {
    const settingsRepository = createFakeSettingsRepository()
    const { put } = createCatalogApp({ user: SUPERUSER, settingsRepository })

    for (const body of [
      { year: 1999, semester: 1 },
      { year: 2101, semester: 1 },
      { year: 2026.5, semester: 1 },
      { year: 2026, semester: 3 },
      { year: 2026, semester: 0 },
      { year: 2026 },
    ]) {
      const { status, body: responseBody } = await put(TERM_PATH, { body })

      expect(status).toBe(422)
      expect(responseBody).toEqual(VALIDATION_ERROR_BODY)
    }

    // Nothing was written by the rejected requests.
    expect(settingsRepository.store.get('activeTerm')?.value).toBe(JSON.stringify(ACTIVE_TERM))
  })

  it('checks schedules for the requested term through the injected checker', async () => {
    const checked: Array<{ year: number; semester: 1 | 2 }> = []
    const termScheduleCheck: CheckTermSchedules = async (term) => {
      checked.push(term)
      return { year: term.year, semester: term.semester, total: 49, withSchedule: 42, withoutSchedule: 5, failed: 2 }
    }
    const { post } = createCatalogApp({ user: SUPERUSER, termScheduleCheck })

    const { status, body } = await post(CHECK_PATH, { body: CHECK_BODY })

    expect(status).toBe(200)
    expect(checked).toEqual([CHECK_BODY])
    expect(body).toEqual({
      year: 2026,
      semester: 2,
      total: 49,
      withSchedule: 42,
      withoutSchedule: 5,
      failed: 2,
    })
  })

  it('answers 503 schedule-check-unavailable when no Sigarra account is configured', async () => {
    const { post } = createCatalogApp({ user: SUPERUSER, termScheduleCheck: null })

    const { status, body } = await post(CHECK_PATH, { body: CHECK_BODY })

    expect(status).toBe(503)
    expect(body).toEqual({ error: 'Something went wrong', code: 'schedule-check-unavailable' })
  })

  it('validates the term on the schedule check body', async () => {
    const { post } = createCatalogApp({ user: SUPERUSER, termScheduleCheck: async () => ({}) as never })

    const { status, body } = await post(CHECK_PATH, { body: { year: 2026, semester: 3 } })

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })
})
