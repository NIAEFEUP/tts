import { describe, expect, it } from 'bun:test'

import type { AdminRepository } from '@/domain/ports/admin.repository'

import { ADMIN } from '../support/auth-test-utils'
import { COURSES, OCCURRENCES, registerAdminGuard, registerCatalogAuthGuard } from '../support/catalog-test-utils'
import { createAdminApp } from '../support/admin-test-utils'

const COURSES_PATH = '/v1/admin/courses'
const OCCURRENCES_PATH = '/v1/admin/occurrences'

// Course unit data every occurrence in the fixtures carries (unit 42).
const BD_UNIT = { acronym: 'BD', name: 'Bases de Dados', courseUnitYear: 2 }

// A repository that fails if it is reached: the 401 and 403 must stop before it.
const unreachable: AdminRepository = {
  async findCoursesByAdmin() {
    throw new Error('the repository must not be called')
  },
  async findAssignedCoursesByAdmin() {
    throw new Error('the repository must not be called')
  },
  async findOccurrencesByAdmin() {
    throw new Error('the repository must not be called')
  },
  async findAssignedOccurrencesByAdmin() {
    throw new Error('the repository must not be called')
  },
  async hasCourseScope() {
    throw new Error('the repository must not be called')
  },
  async hasOccurrenceScope() {
    throw new Error('the repository must not be called')
  },
}

describe('GET /v1/admin/courses', () => {
  it('lists only the courses in my scope, ordered by acronym', async () => {
    const { get } = createAdminApp({
      courseScopes: {
        // MAP is listed first on purpose: the answer must still come ordered.
        [ADMIN.id]: [22990, 22841],
        // Another admin's scope must not leak into mine.
        up000000000: [22201],
      },
    })

    const { status, body } = await get(COURSES_PATH)

    expect(status).toBe(200)
    expect(body).toEqual([COURSES[0], COURSES[1]])
  })

  it('returns an empty list when I have no scope', async () => {
    const { get } = createAdminApp()
    const { status, body } = await get(COURSES_PATH)

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('does not use my occurrence scope', async () => {
    const { get } = createAdminApp({ occurrenceScopes: { [ADMIN.id]: [{ id: 587177, year: 2025 }] } })
    const { status, body } = await get(COURSES_PATH)

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('regression #1180: lets a SUPERUSER see every course with no scope rows', async () => {
    const { get } = createAdminApp({ role: 'SUPERUSER' })
    const { status, body } = await get(COURSES_PATH)

    expect(status).toBe(200)
    expect((body as Array<{ id: number }>).map((course) => course.id).sort((a, b) => a - b)).toEqual(
      COURSES.map((course) => course.id).sort((a, b) => a - b),
    )
  })

  // The guards stop the request before the repository: `unreachable` throws if it is called.
  const { app } = createAdminApp({ role: 'USER', adminRepository: unreachable })
  registerCatalogAuthGuard(app, [COURSES_PATH])
  registerAdminGuard(app, [COURSES_PATH])
})

describe('GET /v1/admin/occurrences', () => {
  it('lists only the occurrences in my scope, with the course unit data, newest year first', async () => {
    const { get } = createAdminApp({
      occurrenceScopes: {
        // 2024 is listed first on purpose: the answer must still come newest first.
        [ADMIN.id]: [
          { id: 587178, year: 2024 },
          { id: 587177, year: 2025 },
        ],
        up000000000: [{ id: 587179, year: 2025 }],
      },
    })

    const { status, body } = await get(OCCURRENCES_PATH)

    expect(status).toBe(200)
    expect(body).toEqual([
      { ...OCCURRENCES[0], ...BD_UNIT, courseAcronym: 'L.EIC' },
      { ...OCCURRENCES[1], ...BD_UNIT, courseAcronym: 'MAP' },
    ])
  })

  it('matches the (id, year) pair, not the id alone', async () => {
    // Same id in two years: only the year in my scope may come back.
    const sameIdOtherYear = { ...OCCURRENCES[0]!, year: 2024 }
    const { get } = createAdminApp({
      occurrences: [OCCURRENCES[0]!, sameIdOtherYear],
      occurrenceScopes: { [ADMIN.id]: [{ id: 587177, year: 2025 }] },
    })

    const { status, body } = await get(OCCURRENCES_PATH)

    expect(status).toBe(200)
    expect(body).toEqual([{ ...OCCURRENCES[0], ...BD_UNIT, courseAcronym: 'L.EIC' }])
  })

  it('regression #1098: names the course of an occurrence when I have no course scope', async () => {
    const { get } = createAdminApp({ occurrenceScopes: { [ADMIN.id]: [{ id: 587178, year: 2024 }] } })
    const { status, body } = await get(OCCURRENCES_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject([{ courseId: 22990, courseAcronym: 'MAP' }])
  })

  it('returns an empty list when I have no scope', async () => {
    const { get } = createAdminApp()
    const { status, body } = await get(OCCURRENCES_PATH)

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('regression #1180: grants every occurrence of a course I administer', async () => {
    // I am admin of course 22841, which has occurrences 587177/2025 and
    // 587179/2025, even with no explicit AdminOccurrence rows.
    const { get } = createAdminApp({ courseScopes: { [ADMIN.id]: [22841] } })
    const { status, body } = await get(OCCURRENCES_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject([
      { id: 587177, year: 2025, courseId: 22841 },
      { id: 587179, year: 2025, courseId: 22841 },
    ])
  })

  it('regression #1180: lets a SUPERUSER see every occurrence with no scope rows', async () => {
    const { get } = createAdminApp({ role: 'SUPERUSER' })
    const { status, body } = await get(OCCURRENCES_PATH)

    expect(status).toBe(200)
    expect((body as Array<{ id: number; year: number }>).map((row) => `${row.id}:${row.year}`).sort()).toEqual(
      OCCURRENCES.map((row) => `${row.id}:${row.year}`).sort(),
    )
  })

  const { app } = createAdminApp({ role: 'USER', adminRepository: unreachable })
  registerCatalogAuthGuard(app, [OCCURRENCES_PATH])
  registerAdminGuard(app, [OCCURRENCES_PATH])
})
