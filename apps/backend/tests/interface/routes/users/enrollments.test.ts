import { describe, expect, it } from 'bun:test'

import type { StudentEnrollment } from '@/domain/ports/enrollment.repository'

import { TEST_USER } from '../support/auth-test-utils'
import { UNAUTHORIZED_BODY } from '../support/catalog-test-utils'
import { createUsersApp } from '../support/user-test-utils'

const enrollments: StudentEnrollment[] = [
  {
    occurrence: {
      id: 12345,
      year: 2025,
      url: 'https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=12345',
      courseUnit: {
        id: 42,
        acronym: 'BD',
        name: 'Bases de Dados',
        semester: 1,
      },
    },
    class: {
      id: 678,
      name: '1LEIC01',
      vacancies: 25,
      slots: [
        {
          id: 901,
          lessonType: 'TP',
          dayOfWeek: 2,
          startMinute: 540,
          durationMin: 120,
          location: 'B108',
          professors: [{ id: 123, acronym: 'AS', name: 'Ana Silva' }],
        },
      ],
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

describe('user enrollments routes', () => {
  it('returns the authenticated student enrollment details', async () => {
    const { status, contentType, body } = await get('/v1/users/me/enrollments')

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toEqual(enrollments)
    expect(queriedUserId).toBe(TEST_USER.id)
  })

  it('returns an empty list when the student has no enrollments', async () => {
    const { get: getEmpty } = createUsersApp({ findByUserId: async () => [] })

    const { status, body } = await getEmpty('/v1/users/me/enrollments')

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('requires a valid session cookie', async () => {
    for (const cookie of [null, 'session=forged']) {
      const { status, body } = await get('/v1/users/me/enrollments', { cookie })

      expect(status).toBe(401)
      expect(body).toEqual(UNAUTHORIZED_BODY)
    }
  })
})
