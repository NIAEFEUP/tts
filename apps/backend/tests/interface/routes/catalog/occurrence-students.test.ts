import { describe, expect, it } from 'bun:test'

import type { EnrolledStudent } from '@/domain/ports/class.repository'
import { TEST_USER } from '../support/auth-test-utils'
import {
  VALIDATION_ERROR_BODY,
  createCatalogApp,
  makeClass,
  registerCatalogAuthGuard,
} from '../support/catalog-test-utils'

const PATH = '/v1/occurrences/587177/students?year=2025'

/**
 * The shared catalog app signed in as a specific NMEC. `TEST_USER.id` keeps
 * the `up` prefix, while `Enrollment.userId` stores the bare NMEC; tests that
 * touch an enrolled student's own id must normalise it.
 */
function signedInAs(id: string) {
  return createCatalogApp({ user: { ...TEST_USER, id } })
}

// A bare, non-enrolled NMEC, matching the ids the auth flow stores.
const { app, get } = signedInAs('209999999')

describe('occurrence students route', () => {
  registerCatalogAuthGuard(app, [PATH])

  it('lists the enrolled students with the class they are in, sorted by name', async () => {
    const { status, contentType, body } = await get(PATH)

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual([
      { id: '202012345', name: 'Ana Silva', classId: 501, className: '1LEIC01' },
      { id: '202054321', name: 'Bruno Costa', classId: 501, className: '1LEIC01' },
    ])
  })

  it('excludes the session user from the roster', async () => {
    const { get: getAsAna } = signedInAs('202012345')

    const { status, body } = await getAsAna(PATH)

    expect(status).toBe(200)
    expect(body).toEqual([{ id: '202054321', name: 'Bruno Costa', classId: 501, className: '1LEIC01' }])
  })

  it('only returns students of the requested (id, year)', async () => {
    // Same occurrence id in two academic years: only the requested year counts.
    const classes = [
      makeClass({ id: 601, name: '2025CLASS' }),
      makeClass({ id: 602, name: '2024CLASS', occurrenceYear: 2024 }),
    ]
    const classStudents: Record<number, EnrolledStudent[]> = {
      601: [{ id: '202000001', name: 'Current Year' }],
      602: [{ id: '202000002', name: 'Previous Year' }],
    }
    const { get: getScoped } = createCatalogApp({ classes, classStudents })

    const { status, body } = await getScoped(PATH)

    expect(status).toBe(200)
    expect(body).toEqual([{ id: '202000001', name: 'Current Year', classId: 601, className: '2025CLASS' }])
  })

  it('orders by class name, then student name, then NMEC', async () => {
    // 1LEIC02 is declared first: class name must win over insertion order.
    const classes = [makeClass({ id: 701, name: '1LEIC02' }), makeClass({ id: 702, name: '1LEIC01' })]
    const classStudents: Record<number, EnrolledStudent[]> = {
      701: [
        { id: '202000003', name: 'Zé Alves' },
        { id: '202000004', name: 'Ana Silva' },
      ],
      702: [
        // Same name in one class: the NMEC breaks the tie.
        { id: '202000009', name: 'Ana Silva' },
        { id: '202000001', name: 'Ana Silva' },
      ],
    }
    const { get: getOrdered } = createCatalogApp({ classes, classStudents })

    const { body } = await getOrdered(PATH)

    expect(body).toEqual([
      { id: '202000001', name: 'Ana Silva', classId: 702, className: '1LEIC01' },
      { id: '202000009', name: 'Ana Silva', classId: 702, className: '1LEIC01' },
      { id: '202000004', name: 'Ana Silva', classId: 701, className: '1LEIC02' },
      { id: '202000003', name: 'Zé Alves', classId: 701, className: '1LEIC02' },
    ])
  })

  describe('regression #1020', () => {
    // https://github.com/NIAEFEUP/tts/issues/1020 — a student enrolled in both a
    // T and a TP class of the same occurrence appeared twice in the roster.
    it('lists a student in several classes of the occurrence once, keeping the first class', async () => {
      // A student can hold T and TP classes in one occurrence; the picker lists
      // people, so only the first class in the sorted order survives.
      const classes = [makeClass({ id: 801, name: '1LEIC01' }), makeClass({ id: 802, name: '1LEIC02' })]
      const classStudents: Record<number, EnrolledStudent[]> = {
        801: [{ id: '202000001', name: 'Ana Silva' }],
        802: [
          { id: '202000001', name: 'Ana Silva' },
          { id: '202000002', name: 'Bruno Costa' },
        ],
      }
      const { get: getDeduped } = createCatalogApp({ classes, classStudents })

      const { body } = await getDeduped(PATH)

      expect(body).toEqual([
        { id: '202000001', name: 'Ana Silva', classId: 801, className: '1LEIC01' },
        { id: '202000002', name: 'Bruno Costa', classId: 802, className: '1LEIC02' },
      ])
    })
  })

  it('returns an empty list when an existing occurrence has no enrollments', async () => {
    // 587179/2025 exists but its class has no enrolled students.
    const { status, body } = await get('/v1/occurrences/587179/students?year=2025')

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('an unknown occurrence answers 404 occurrence-not-found', async () => {
    const { status, body } = await get('/v1/occurrences/999999/students?year=2025')

    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Occurrence 999999 not found', code: 'occurrence-not-found' })
  })

  it('the same occurrence id with a different year answers 404', async () => {
    const { status, body } = await get('/v1/occurrences/587177/students?year=2020')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'occurrence-not-found' })
  })

  it('omitting year is rejected by the query schema', async () => {
    const { status, body } = await get('/v1/occurrences/587177/students')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('a non-numeric year is rejected by the query schema', async () => {
    const { status, body } = await get('/v1/occurrences/587177/students?year=20x5')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('a non-numeric occurrence id is rejected by the params schema', async () => {
    const { status, body } = await get('/v1/occurrences/abc/students?year=2025')

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })
})
