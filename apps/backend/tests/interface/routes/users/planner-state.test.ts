import { describe, expect, it } from 'bun:test'

import { TEST_USER } from '../support/auth-test-utils'
import { createFakeSettingsRepository } from '../support/catalog-test-utils'
import { UNAUTHORIZED_BODY, VALIDATION_ERROR_BODY } from '../support/http-test-utils'
import { createFakePlannerStates, createPlannerStateApp } from '../support/user-test-utils'

const SAVED_AT = new Date('2026-11-20T09:30:00.000Z')
const MAX_STATE_LENGTH = 64 * 1024
/** Far from the real date, so these tests fail if the year ever comes from the clock. */
const ACTIVE_YEAR = 2040
const activeTermSettings = () => createFakeSettingsRepository({ activeTerm: { year: ACTIVE_YEAR, semester: 2 } })

/**
 * A planner state shaped like the frontend's: `options` schedules, each with
 * a title and `courses` picked classes. The backend never parses it; the shape
 * only makes the sizes realistic.
 */
function plannerStateOf(options: number, courses: number) {
  return JSON.stringify({
    selectedOption: 0,
    options: Array.from({ length: options }, (_, option) => ({
      name: `Horário ${option + 1}`,
      courses: Array.from({ length: courses }, (_, course) => ({
        courseId: 540_000 + course,
        pickedClassId: 1_200_000 + option * 100 + course,
        locked: false,
        filteredTeachers: [230_000 + course, 230_100 + course],
        hide: ['T'],
      })),
    })),
  })
}

const SAVED_STATE = plannerStateOf(2, 3)
const NEW_STATE = plannerStateOf(3, 4)
const NOT_FOUND_BODY = { error: 'No planner state saved for 2025', code: 'planner-state-not-found' }

/** A fresh app whose test user already saved a draft for 2025. */
function withSavedDraft() {
  const fake = createFakePlannerStates([
    { userId: TEST_USER.id, year: 2025, state: SAVED_STATE, updatedAt: SAVED_AT },
    { userId: 'someone-else', year: 2024, state: 'not mine', updatedAt: SAVED_AT },
  ])
  return { fake, ...createPlannerStateApp(fake.repository) }
}

describe('planner state routes', () => {
  describe('GET /v1/users/me/planner-state/:year', () => {
    it('returns the saved state and when it was saved', async () => {
      const { get } = withSavedDraft()
      const { status, contentType, body } = await get('/v1/users/me/planner-state/2025')

      expect(status).toBe(200)
      expect(contentType).toMatch(/^application\/json/)
      expect(body).toEqual({ year: 2025, state: SAVED_STATE, updatedAt: '2026-11-20T09:30:00.000Z' })
    })

    it('answers 404 when nothing was saved for that year', async () => {
      const { get } = createPlannerStateApp()
      const { status, body } = await get('/v1/users/me/planner-state/2025')

      expect(status).toBe(404)
      expect(body).toEqual(NOT_FOUND_BODY)
    })

    it("never returns another student's draft", async () => {
      const { get } = withSavedDraft()
      const { status } = await get('/v1/users/me/planner-state/2024')

      expect(status).toBe(404)
    })

    it('rejects a year that is not a number', async () => {
      const { get } = createPlannerStateApp()
      const { status, body } = await get('/v1/users/me/planner-state/current')

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
    })
  })

  describe('GET /v1/users/me/planner-state', () => {
    it('returns the draft for the year of the active term, whatever the date', async () => {
      const year = ACTIVE_YEAR
      const fake = createFakePlannerStates([
        { userId: TEST_USER.id, year, state: 'current', updatedAt: SAVED_AT },
        { userId: TEST_USER.id, year: year - 1, state: 'last year', updatedAt: SAVED_AT },
      ])
      const { get } = createPlannerStateApp(fake.repository, activeTermSettings())
      const { status, body } = await get('/v1/users/me/planner-state')

      expect(status).toBe(200)
      expect(body).toEqual({ year, state: 'current', updatedAt: SAVED_AT.toISOString() })
    })

    it('answers 404 when nothing was saved for the active academic year', async () => {
      const { get } = createPlannerStateApp(undefined, activeTermSettings())
      const { status, body } = await get('/v1/users/me/planner-state')

      expect(status).toBe(404)
      expect(body).toEqual({ error: `No planner state saved for ${ACTIVE_YEAR}`, code: 'planner-state-not-found' })
    })
  })

  describe('PUT /v1/users/me/planner-state/:year', () => {
    it('saves the state for the signed-in student and returns it', async () => {
      const { fake, put } = withSavedDraft()
      const { status, body } = await put('/v1/users/me/planner-state/2026', { body: { state: NEW_STATE } })

      expect(status).toBe(200)
      expect(body).toMatchObject({ year: 2026, state: NEW_STATE })
      expect(fake.rows.get(fake.key(TEST_USER.id, 2026))?.state).toBe(NEW_STATE)
    })

    it('replaces an existing state and moves updatedAt forward', async () => {
      const { put, get } = withSavedDraft()
      const { status, body } = await put('/v1/users/me/planner-state/2025', { body: { state: NEW_STATE } })
      const saved = body as { state: string; updatedAt: string }

      expect(status).toBe(200)
      expect(saved.state).toBe(NEW_STATE)
      expect(Date.parse(saved.updatedAt)).toBeGreaterThan(SAVED_AT.getTime())
      expect((await get('/v1/users/me/planner-state/2025')).body).toEqual({ year: 2025, ...saved })
    })

    it('stores only the state, never a generated avatar or other field sent alongside it', async () => {
      const { fake, put } = withSavedDraft()
      await put('/v1/users/me/planner-state/2026', {
        body: { state: NEW_STATE, avatar: '<svg>…</svg>', schemaVersion: 1 },
      })

      expect(fake.rows.get(fake.key(TEST_USER.id, 2026))).toEqual({
        userId: TEST_USER.id,
        year: 2026,
        state: NEW_STATE,
        updatedAt: expect.any(Date),
      })
    })

    it('rejects a state that is not a string', async () => {
      const { put } = createPlannerStateApp()
      const { status, body } = await put('/v1/users/me/planner-state/2026', { body: { state: { courses: [] } } })

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
    })

    it('accepts a whole-planner state of several kilobytes', async () => {
      const { put } = createPlannerStateApp()
      const state = plannerStateOf(10, 12)
      expect(state.length).toBeGreaterThan(4096)

      const { status, body } = await put('/v1/users/me/planner-state/2026', { body: { state } })

      expect(status).toBe(200)
      expect(body).toMatchObject({ year: 2026, state })
    })

    it('accepts years 2000 to 2100 and rejects the ones around them', async () => {
      const { put } = createPlannerStateApp()
      const statusFor = async (year: number) =>
        (await put(`/v1/users/me/planner-state/${year}`, { body: { state: 'x' } })).status

      expect(await statusFor(1999)).toBe(422)
      expect(await statusFor(2000)).toBe(200)
      expect(await statusFor(2100)).toBe(200)
      expect(await statusFor(2101)).toBe(422)
    })

    it('counts the state limit in characters, so accents do not lower it', async () => {
      const { put } = createPlannerStateApp()
      const { status } = await put('/v1/users/me/planner-state/2026', {
        body: { state: 'á'.repeat(MAX_STATE_LENGTH) },
      })

      expect(status).toBe(200)
    })

    it('rejects a state over 65 536 characters', async () => {
      const { put } = createPlannerStateApp()
      const { status, body } = await put('/v1/users/me/planner-state/2026', {
        body: { state: 'x'.repeat(MAX_STATE_LENGTH + 1) },
      })

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
    })

    it('rejects an empty state', async () => {
      const { put } = createPlannerStateApp()
      const { status, body } = await put('/v1/users/me/planner-state/2026', { body: { state: '' } })

      expect(status).toBe(422)
      expect(body).toEqual(VALIDATION_ERROR_BODY)
    })
  })

  describe('DELETE /v1/users/me/planner-state/:year', () => {
    it('clears the draft for that year', async () => {
      const { fake, del, get } = withSavedDraft()
      const { status, body } = await del('/v1/users/me/planner-state/2025')

      expect(status).toBe(204)
      expect(body).toBeNull()
      expect(fake.rows.has(fake.key(TEST_USER.id, 2025))).toBe(false)
      expect((await get('/v1/users/me/planner-state/2025')).status).toBe(404)
    })

    it('answers 204 when there was nothing to clear', async () => {
      const { del } = createPlannerStateApp()
      const { status } = await del('/v1/users/me/planner-state/2030')

      expect(status).toBe(204)
    })

    it("leaves another student's draft alone", async () => {
      const { fake, del } = withSavedDraft()
      await del('/v1/users/me/planner-state/2024')

      expect(fake.rows.has(fake.key('someone-else', 2024))).toBe(true)
    })
  })

  describe('authentication', () => {
    const { request } = createPlannerStateApp()
    const routes = [
      ['GET', '/v1/users/me/planner-state'],
      ['GET', '/v1/users/me/planner-state/2025'],
      ['PUT', '/v1/users/me/planner-state/2025'],
      ['DELETE', '/v1/users/me/planner-state/2025'],
    ] as const

    for (const [method, path] of routes) {
      it(`rejects an anonymous ${method} ${path} with a 401`, async () => {
        const { status, body } = await request(path, { method, cookie: null, body: { state: 'x' } })

        expect(status).toBe(401)
        expect(body).toEqual(UNAUTHORIZED_BODY)
      })
    }
  })
})
