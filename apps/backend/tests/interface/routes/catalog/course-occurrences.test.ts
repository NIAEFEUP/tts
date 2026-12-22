import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import type { EnsureOccurrenceClasses } from '@/application/use-cases/catalog/ensure-occurrence-classes'
import type { ClassWithSlots } from '@/domain/ports/class.repository'
import { TEST_SESSION_TOKEN } from '../support/auth-test-utils'
import {
  CLASSES,
  COURSE_UNITS,
  OCCURRENCES,
  EXCHANGE_PERIODS,
  VALIDATION_ERROR_BODY,
  createCatalogApp,
  makeClass,
  registerCatalogAuthGuard,
  withCourseUnit,
} from '../support/catalog-test-utils'

// One feature, two prefixes: "view course occurrences" is served by both
// `/v1/courses/:id/occurrences` and `/v1/occurrences/:id`, so they share one suite.

const { app, get } = createCatalogApp()

// The enriched occurrence shape: the occurrence joined with its course unit's
// human-readable fields. `GET /v1/courses/:id/occurrences` and
// `GET /v1/occurrences/:id` both return it. `withCourseUnit` is the same helper
// the fake repository joins with, so the assertions cannot drift from it.
const BD_2025 = withCourseUnit(OCCURRENCES[0], COURSE_UNITS[0])
const COMP_2025 = withCourseUnit(OCCURRENCES[2], COURSE_UNITS[1])

describe('occurrence routes', () => {
  registerCatalogAuthGuard(app, [
    '/v1/courses/22841/occurrences',
    '/v1/courses/22841/periods',
    '/v1/occurrences/587177?year=2025',
    '/v1/occurrences/587177/classes?year=2025',
    '/v1/occurrences/587177/slots?year=2025',
    '/v1/occurrences/587177/periods?year=2025',
  ])

  // --- GET /v1/courses/:id/occurrences ---

  it('a course lists all its occurrences when no filters are given', async () => {
    const { status, contentType, body } = await get('/v1/courses/22841/occurrences')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    // Course 22841 has two occurrences (units 42 and 43, both year 2025).
    // Sorted newest year first, then by id ascending.
    expect(body).toEqual([BD_2025, COMP_2025])
  })

  it('each occurrence carries its course unit acronym, name, and curricular year', async () => {
    const { body } = await get('/v1/courses/22841/occurrences')

    // BD is a 2nd-year unit, COMP a 1st-year one: the picker groups its year
    // tabs by this field, so a bare academic `year` would not be enough.
    expect(body).toMatchObject([
      { courseUnitId: 42, acronym: 'BD', courseUnitYear: 2 },
      { courseUnitId: 43, acronym: 'COMP', courseUnitYear: 1 },
    ])
  })

  it('the year query param filters the occurrences', async () => {
    const { status, body } = await get('/v1/courses/22841/occurrences?year=2025')

    expect(status).toBe(200)
    expect(body).toEqual([BD_2025, COMP_2025])
  })

  it('a year with no matching occurrences answers an empty list, not an error', async () => {
    const { status, body } = await get('/v1/courses/22841/occurrences?year=2020')

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('the semester query param filters the occurrences', async () => {
    // Semester lives on the occurrence: 587177/BD is 1st, 587179/COMP is 2nd.
    const sem1 = await get('/v1/courses/22841/occurrences?semester=1')
    const sem2 = await get('/v1/courses/22841/occurrences?semester=2')

    expect(sem1.body).toEqual([BD_2025])
    expect(sem2.body).toEqual([COMP_2025])
  })

  it('the year and semester filters combine', async () => {
    const { status, body } = await get('/v1/courses/22841/occurrences?year=2025&semester=2')

    expect(status).toBe(200)
    expect(body).toEqual([COMP_2025])
  })

  it('a course with no occurrences answers an empty list, not an error', async () => {
    // Course 22201 exists but has no course units and therefore no occurrences.
    const { status, body } = await get('/v1/courses/22201/occurrences')

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('an unknown course id answers 404 course-not-found', async () => {
    const { status, body } = await get('/v1/courses/99999/occurrences')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Course 99999 not found', code: 'course-not-found' })
  })

  it('a non-numeric course id is rejected by the params schema, not the handler', async () => {
    const { status, body } = await get('/v1/courses/not-a-number/occurrences')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('a semester outside {1, 2} is rejected by the query schema', async () => {
    const { status, body } = await get('/v1/courses/22841/occurrences?semester=3')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  // --- GET /v1/occurrences/:id ---

  it('an occurrence is returned by its composite key (id, year) with its course unit fields', async () => {
    const { status, contentType, body } = await get('/v1/occurrences/587177?year=2025')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    // The response enriches the bare occurrence with the course unit's name,
    // acronym, and curricular year so the client needs no second round-trip.
    expect(body).toEqual(BD_2025)
  })

  it('the same occurrence id with a different year answers 404', async () => {
    // Sigarra reuses occurrence ids across years — (id, year) is the real key.
    const { status, body } = await get('/v1/occurrences/587177?year=2020')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Occurrence 587177 not found', code: 'occurrence-not-found' })
  })

  it('an unknown occurrence id answers 404 occurrence-not-found', async () => {
    const { status, body } = await get('/v1/occurrences/99999?year=2025')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Occurrence 99999 not found', code: 'occurrence-not-found' })
  })

  it('a non-numeric occurrence id is rejected by the params schema, not the handler', async () => {
    const { status, body } = await get('/v1/occurrences/not-a-number?year=2025')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('omitting year is rejected by the query schema because year is required', async () => {
    // `year` is required for /occurrences/:id — without it the composite PK
    // cannot be resolved and the endpoint would be ambiguous.
    const { status, body } = await get('/v1/occurrences/587177')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('a non-numeric year is rejected by the query schema', async () => {
    const { status, body } = await get('/v1/occurrences/587177?year=abc')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('returns an occurrence with its classes, schedule slots, and professors', async () => {
    const { status, contentType, body } = await get('/v1/occurrences/587177/classes?year=2025')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual({
      ...BD_2025,
      classes: [
        {
          id: CLASSES[0].id,
          name: CLASSES[0].name,
          vacancies: CLASSES[0].vacancies,
          filteredTeachers: CLASSES[0].filteredTeachers,
          slots: CLASSES[0].slots,
        },
      ],
    })
  })

  it('looks up classes for the requested year, not a fixed one', async () => {
    // Occurrence ids repeat across years, so (id, year) is the real key. Give
    // occurrence 587177 a 2024 sibling with its own class: a handler that
    // hard-coded 2025, or dropped query.year, would return the wrong classes.
    const { get: getAcrossYears } = createCatalogApp({
      occurrences: [OCCURRENCES[0], { ...OCCURRENCES[0], year: 2024, hash: 'hash-bd-2024' }],
    })

    const in2024 = await getAcrossYears('/v1/occurrences/587177/classes?year=2024')
    const in2025 = await getAcrossYears('/v1/occurrences/587177/classes?year=2025')

    expect(in2024.status).toBe(200)
    expect(in2024.body).toMatchObject({ year: 2024, classes: [{ id: 503 }] })
    expect(in2025.body).toMatchObject({ year: 2025, classes: [{ id: 501 }] })
  })

  it('returns an empty class list for an occurrence with no classes', async () => {
    const { status, body } = await get('/v1/occurrences/587178/classes?year=2024')

    expect(status).toBe(200)
    expect(body).toMatchObject({ classes: [] })
  })

  it('returns 404 when the occurrence does not exist for the requested year', async () => {
    const { status, body } = await get('/v1/occurrences/587177/classes?year=2020')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Occurrence 587177 not found', code: 'occurrence-not-found' })
  })

  it('waits for a cold refresh before responding and returns the refreshed classes', async () => {
    const classes: ClassWithSlots[] = []
    const calls: Array<{ id: number; year: number }> = []
    const classesRefresh: EnsureOccurrenceClasses = async ({ id, year }) => {
      calls.push({ id, year })
      classes.push(makeClass({ id: 777, occurrenceId: id, occurrenceYear: year, name: '1LEIC09' }))
      return { status: 'refreshed', classesSyncedAt: new Date('2026-12-15T00:00:00Z') }
    }
    const { get: getWithRefresh } = createCatalogApp({ classes, classesRefresh })

    const { status, body } = await getWithRefresh('/v1/occurrences/587178/classes?year=2024')

    expect(status).toBe(200)
    expect(calls).toEqual([{ id: 587178, year: 2024 }])
    expect(body).toMatchObject({ classes: [{ id: 777, name: '1LEIC09' }] })
  })

  it('waits for a busy cross-instance cold refresh until it completes', async () => {
    const classes: ClassWithSlots[] = []
    let calls = 0
    const classesRefresh: EnsureOccurrenceClasses = async ({ id, year }) => {
      calls++
      if (calls === 1) return { status: 'busy' }
      classes.push(makeClass({ id: 779, occurrenceId: id, occurrenceYear: year, name: '1LEIC07' }))
      return { status: 'refreshed', classesSyncedAt: new Date('2026-12-15T00:00:00Z') }
    }
    const { get: getWithRefresh } = createCatalogApp({
      classes,
      classesRefresh,
      classesRefreshWaitMs: 1_000,
    })

    const { status, body } = await getWithRefresh('/v1/occurrences/587178/classes?year=2024')

    expect(status).toBe(200)
    expect(calls).toBe(2)
    expect(body).toMatchObject({ classes: [{ id: 779, name: '1LEIC07' }] })
  })

  it('bounds a cold read wait and returns cached rows while the refresh continues', async () => {
    let release: (() => void) | undefined
    const classesRefresh: EnsureOccurrenceClasses = async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return { status: 'missing' }
    }
    const { get: getWithRefresh } = createCatalogApp({
      classes: [],
      classesRefresh,
      classesRefreshWaitMs: 20,
    })

    const started = Date.now()
    const { status, body } = await getWithRefresh('/v1/occurrences/587178/classes?year=2024')
    release?.()

    expect(status).toBe(200)
    expect(body).toMatchObject({ classes: [] })
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('re-reads the occurrence after a cold refresh so the hash matches the new classes', async () => {
    const occurrences = OCCURRENCES.map((row) => ({ ...row }))
    const target = occurrences.find((row) => row.id === 587178 && row.year === 2024)!
    const classes: ClassWithSlots[] = []
    const classesRefresh: EnsureOccurrenceClasses = async ({ id, year }) => {
      target.hash = 'refreshed-hash'
      classes.push(makeClass({ id: 778, occurrenceId: id, occurrenceYear: year, name: '1LEIC08' }))
      return { status: 'refreshed', classesSyncedAt: new Date('2026-12-15T00:00:00Z') }
    }
    const { get: getWithRefresh } = createCatalogApp({ occurrences, classes, classesRefresh })

    const { status, body } = await getWithRefresh('/v1/occurrences/587178/classes?year=2024')

    expect(status).toBe(200)
    expect(body).toMatchObject({ hash: 'refreshed-hash', classes: [{ id: 778 }] })
  })

  it('returns warm cached classes without waiting for a slow refresh', async () => {
    let called = false
    const classesRefresh: EnsureOccurrenceClasses = () => {
      called = true
      return new Promise(() => {})
    }
    const { get: getWithRefresh } = createCatalogApp({ classesRefresh })

    const { status, body } = await getWithRefresh('/v1/occurrences/587177/classes?year=2025')

    expect(status).toBe(200)
    expect(called).toBe(true)
    expect(body).toMatchObject({ classes: [{ id: 501 }] })
  })

  it('keeps serving cached classes when the refresh fails', async () => {
    let failed = false
    const classesRefresh: EnsureOccurrenceClasses = async () => {
      failed = true
      throw new Error('Sigarra is down')
    }
    const { get: getWithRefresh } = createCatalogApp({ classesRefresh })

    const { status, body } = await getWithRefresh('/v1/occurrences/587177/classes?year=2025')
    await Promise.resolve()

    expect(status).toBe(200)
    expect(failed).toBe(true)
    expect(body).toMatchObject({ classes: [{ id: 501 }] })
  })

  it('answers 200 empty when a cold refresh fails', async () => {
    const classesRefresh: EnsureOccurrenceClasses = async () => {
      throw new Error('Sigarra is down')
    }
    const { get: getWithRefresh } = createCatalogApp({ classes: [], classesRefresh })

    const { status, body } = await getWithRefresh('/v1/occurrences/587178/classes?year=2024')

    expect(status).toBe(200)
    expect(body).toMatchObject({ classes: [] })
  })

  it('does not trigger a refresh when the occurrence is missing', async () => {
    let calls = 0
    const classesRefresh: EnsureOccurrenceClasses = async () => {
      calls++
      return { status: 'missing' }
    }
    const { get: getWithRefresh } = createCatalogApp({ classesRefresh })

    const { status } = await getWithRefresh('/v1/occurrences/587177/classes?year=2020')

    expect(status).toBe(404)
    expect(calls).toBe(0)
  })

  describe('regression #1069', () => {
    // https://github.com/NIAEFEUP/tts/issues/1069
    it('a stale occurrence refreshes on read without an operator command', async () => {
      const classes: ClassWithSlots[] = []
      let refreshes = 0
      const classesRefresh: EnsureOccurrenceClasses = async ({ id, year }) => {
        refreshes++
        classes.push(makeClass({ id: 888, occurrenceId: id, occurrenceYear: year, name: '1LEIC10' }))
        return { status: 'refreshed', classesSyncedAt: new Date('2026-12-15T00:00:00Z') }
      }
      const { get: getWithRefresh } = createCatalogApp({ occurrences: OCCURRENCES, classes, classesRefresh })

      const { status, body } = await getWithRefresh('/v1/occurrences/587178/classes?year=2024')

      expect(status).toBe(200)
      expect(refreshes).toBe(1)
      expect(body).toMatchObject({ classes: [{ id: 888, name: '1LEIC10' }] })
    })
  })

  it('lists each occurrence slot once and includes every class sharing it', async () => {
    const sharedClass = {
      ...CLASSES[0],
      id: 504,
      name: '1LEIC02',
      slots: [CLASSES[0].slots[0]],
    }
    const { get: getWithSharedClass } = createCatalogApp({ classes: [...CLASSES, sharedClass] })
    const { status, contentType, body } = await getWithSharedClass('/v1/occurrences/587177/slots?year=2025')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual([
      {
        ...CLASSES[0].slots[0],
        classes: [
          { id: 501, name: '1LEIC01' },
          { id: 504, name: '1LEIC02' },
        ],
      },
      {
        ...CLASSES[0].slots[1],
        classes: [{ id: 501, name: '1LEIC01' }],
      },
    ])
  })

  it('requires year when listing occurrence slots', async () => {
    const { status, body } = await get('/v1/occurrences/587177/slots')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('the same occurrence id with a different year answers 404 on slots', async () => {
    const { status, body } = await get('/v1/occurrences/587177/slots?year=2020')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Occurrence 587177 not found', code: 'occurrence-not-found' })
  })

  // --- GET /v1/occurrences/:id/periods ---

  it('an occurrence lists its exchange periods ordered by startsAt', async () => {
    const { status, contentType, body } = await get('/v1/occurrences/587177/periods?year=2025')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    // The fixture is out of order on purpose; Dates serialize to ISO strings.
    expect(body).toEqual([
      {
        ...EXCHANGE_PERIODS[1],
        startsAt: '2025-09-01T00:00:00.000Z',
        endsAt: '2025-09-15T00:00:00.000Z',
      },
      {
        ...EXCHANGE_PERIODS[0],
        startsAt: '2026-02-01T00:00:00.000Z',
        endsAt: '2026-02-15T00:00:00.000Z',
      },
    ])
  })

  it('only the periods of the requested (id, year) are returned', async () => {
    // 587177 also has a period in 2024; it must not leak into 2025.
    const { body } = await get('/v1/occurrences/587177/periods?year=2025')

    expect(body).toHaveLength(2)
  })

  it('an occurrence with no periods answers an empty list, not an error', async () => {
    const { get: getWithout } = createCatalogApp({
      exchangePeriods: EXCHANGE_PERIODS.filter((p) => p.occurrenceId !== 587179),
    })
    const { status, body } = await getWithout('/v1/occurrences/587179/periods?year=2025')

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('an occurrence answers an empty list when there are no periods at all', async () => {
    const { get: getEmpty } = createCatalogApp({ exchangePeriods: [] })
    const { status, body } = await getEmpty('/v1/occurrences/587179/periods?year=2025')

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('an unknown occurrence answers 404 occurrence-not-found', async () => {
    const { status, body } = await get('/v1/occurrences/99999/periods?year=2025')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Occurrence 99999 not found', code: 'occurrence-not-found' })
  })

  it('the same occurrence id with a different year answers 404 on periods', async () => {
    const { status, body } = await get('/v1/occurrences/587177/periods?year=2020')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Occurrence 587177 not found', code: 'occurrence-not-found' })
  })

  it('omitting year on periods is rejected by the query schema', async () => {
    const { status, body } = await get('/v1/occurrences/587177/periods')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('a non-numeric occurrence id on periods is rejected by the params schema', async () => {
    const { status, body } = await get('/v1/occurrences/not-a-number/periods?year=2025')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  // --- GET /v1/courses/:id/periods ---

  it('a course lists its distinct exchange windows ordered by startsAt', async () => {
    const { status, contentType, body } = await get('/v1/courses/22841/periods')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    // 587179/2025 repeats the September window of 587177/2025: it appears once,
    // carrying the smallest id of the rows that share the window.
    // The 2024 period of the same id and the other course's period are out.
    expect(body).toEqual([
      {
        id: 'period-587177-2025-09',
        startsAt: '2025-09-01T00:00:00.000Z',
        endsAt: '2025-09-15T00:00:00.000Z',
      },
      {
        id: 'period-587177-2025-02',
        startsAt: '2026-02-01T00:00:00.000Z',
        endsAt: '2026-02-15T00:00:00.000Z',
      },
    ])
  })

  it('another course only gets its own windows', async () => {
    const { status, body } = await get('/v1/courses/22990/periods')

    expect(status).toBe(200)
    expect(body).toEqual([
      { id: 'period-587178-2024-10', startsAt: '2024-10-01T00:00:00.000Z', endsAt: '2024-10-15T00:00:00.000Z' },
    ])
  })

  it('a course with no periods answers an empty list, not an error', async () => {
    // Course 22201 exists but has no occurrences.
    const { status, body } = await get('/v1/courses/22201/periods')

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('an unknown course id answers 404 course-not-found on periods', async () => {
    const { status, body } = await get('/v1/courses/99999/periods')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Course 99999 not found', code: 'course-not-found' })
  })

  it('a non-numeric course id on periods is rejected by the params schema', async () => {
    const { status, body } = await get('/v1/courses/not-a-number/periods')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  // Regression #1135: Elysia 1.4.32 applies schema defaults to Bun's
  // non-configurable request.params when served through Bun.serve, throwing
  // 500 on every route with a numeric path param. `app.handle()` bypasses that
  // adapter path, so this case must start a real listener and use fetch.
  // https://github.com/NIAEFEUP/tts/issues/1135
  describe('regression #1135', () => {
    const { app: servedApp } = createCatalogApp()
    let baseUrl = ''

    beforeAll(() => {
      servedApp.listen(0)
      baseUrl = `http://localhost:${servedApp.server!.port}`
    })

    afterAll(() => {
      servedApp.stop()
    })

    it('regression #1135: serves a numeric path param through Bun.serve', async () => {
      const response = await fetch(`${baseUrl}/v1/courses/22841/occurrences?year=2025`, {
        headers: { cookie: `session=${TEST_SESSION_TOKEN}` },
      })

      expect(response.status).toBe(200)
      const body = (await response.json()) as Array<{ id: number; acronym: string }>
      expect(body.map(({ id, acronym }) => ({ id, acronym }))).toEqual([
        { id: 587177, acronym: 'BD' },
        { id: 587179, acronym: 'COMP' },
      ])
    })

    it('regression #1135: rejects a non-numeric path param with 422', async () => {
      const response = await fetch(`${baseUrl}/v1/courses/not-a-number/occurrences?year=2025`, {
        headers: { cookie: `session=${TEST_SESSION_TOKEN}` },
      })

      expect(response.status).toBe(422)
      expect(await response.json()).toEqual(VALIDATION_ERROR_BODY)
    })
  })
})
