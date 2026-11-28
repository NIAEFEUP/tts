import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'

import {
  CLASSES,
  COURSE_UNITS,
  OCCURRENCES,
  VALIDATION_ERROR_BODY,
  createCatalogApp,
  registerCatalogAuthGuard,
  withCourseUnit,
} from '../support/catalog-test-utils'

const { app, get } = createCatalogApp()

const BD_2025 = withCourseUnit(OCCURRENCES[0], COURSE_UNITS[0])
const PATH = '/v1/occurrences/587177/exchange-metadata?year=2025'

describe('occurrence exchange-metadata route', () => {
  registerCatalogAuthGuard(app, [PATH])

  afterEach(() => setSystemTime())

  it('returns the occurrence, its classes and the period open now', async () => {
    setSystemTime(new Date('2025-09-10T00:00:00Z'))

    const { status, contentType, body } = await get(PATH)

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
      period: {
        id: 'period-587177-2025-09',
        occurrenceId: 587177,
        occurrenceYear: 2025,
        startsAt: '2025-09-01T00:00:00.000Z',
        endsAt: '2025-09-15T00:00:00.000Z',
      },
    })
  })

  it('returns the next period to open when none is open', async () => {
    setSystemTime(new Date('2025-11-01T00:00:00Z'))

    const { body } = await get(PATH)

    expect(body).toMatchObject({ period: { id: 'period-587177-2025-02' } })
  })

  it('returns a null period once every period has ended', async () => {
    setSystemTime(new Date('2027-01-01T00:00:00Z'))

    const { status, body } = await get(PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({ period: null })
  })

  it('only considers the periods of the requested (id, year)', async () => {
    // 587177/2024 has a September 2024 period; it must not leak into 2025.
    setSystemTime(new Date('2024-09-10T00:00:00Z'))

    const { body } = await get(PATH)

    expect(body).toMatchObject({ period: { id: 'period-587177-2025-09' } })
  })

  it('an unknown occurrence answers 404 occurrence-not-found', async () => {
    const { status, body } = await get('/v1/occurrences/999999/exchange-metadata?year=2025')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Occurrence 999999 not found', code: 'occurrence-not-found' })
  })

  it('the same occurrence id with a different year answers 404', async () => {
    const { status, body } = await get('/v1/occurrences/587177/exchange-metadata?year=2020')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'occurrence-not-found' })
  })

  it('omitting year is rejected by the query schema', async () => {
    const { status, body } = await get('/v1/occurrences/587177/exchange-metadata')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('a non-numeric occurrence id is rejected by the params schema', async () => {
    const { status, body } = await get('/v1/occurrences/abc/exchange-metadata?year=2025')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })
})
