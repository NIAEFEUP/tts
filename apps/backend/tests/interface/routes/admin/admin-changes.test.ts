import { describe, expect, it } from 'bun:test'

import type { AdminUser } from '@/domain/ports/admin-user.repository'
import { FORBIDDEN_BODY, UNAUTHORIZED_BODY, VALIDATION_ERROR_BODY } from '../support/http-test-utils'
import { createAdminUsersApp, unreachableAdminUserRepository, type FakeAdminChange } from '../support/admin-test-utils'

const PATH = '/v1/admin/changes'

// The signed-in session user created by `createAdminUsersApp` for SUPERUSER.
const ACTOR_ID = 'up202012345'
const OTHER_ACTOR_ID = 'up202200001'
const ALICE_ID = '202300001'
const BOB_ID = '202300002'

const createdAt = (day: number) => new Date(`2026-01-${String(day).padStart(2, '0')}T12:00:00.000Z`)

function makeUser(id: string, name: string, role: AdminUser['role'] = 'USER'): AdminUser {
  return { id, name, email: `${id}@up.pt`, role, createdAt: createdAt(1) }
}

function fixtureUsers(): AdminUser[] {
  return [
    makeUser(ACTOR_ID, 'Ana Silva', 'SUPERUSER'),
    makeUser(OTHER_ACTOR_ID, 'Bruno Costa', 'SUPERUSER'),
    makeUser(ALICE_ID, 'Alice Ferreira'),
    makeUser(BOB_ID, 'Beatriz Bastos'),
  ]
}

function fixtureChanges(): FakeAdminChange[] {
  return [
    {
      id: 'change-role-old',
      userId: ALICE_ID,
      changedById: ACTOR_ID,
      kind: 'ROLE',
      fromRole: 'USER',
      toRole: 'ADMIN',
      createdAt: createdAt(2),
    },
    {
      id: 'change-course',
      userId: ALICE_ID,
      changedById: OTHER_ACTOR_ID,
      kind: 'COURSE_SCOPE',
      action: 'GRANT',
      courseId: 22841,
      createdAt: createdAt(3),
    },
    {
      id: 'change-occurrence',
      userId: BOB_ID,
      changedById: ACTOR_ID,
      kind: 'OCCURRENCE_SCOPE',
      action: 'REVOKE',
      occurrenceId: 587177,
      occurrenceYear: 2025,
      createdAt: createdAt(4),
    },
    // Same instant: the id breaks the tie descending.
    {
      id: 'change-tie-a',
      userId: ALICE_ID,
      changedById: ACTOR_ID,
      kind: 'ROLE',
      fromRole: 'ADMIN',
      toRole: 'USER',
      createdAt: createdAt(5),
    },
    {
      id: 'change-tie-b',
      userId: BOB_ID,
      changedById: ACTOR_ID,
      kind: 'ROLE',
      fromRole: 'USER',
      toRole: 'ADMIN',
      createdAt: createdAt(5),
    },
  ]
}

const userRef = (id: string, name: string) => ({ id, name })
const ACTOR = userRef(ACTOR_ID, 'Ana Silva')
const OTHER_ACTOR = userRef(OTHER_ACTOR_ID, 'Bruno Costa')
const ALICE = userRef(ALICE_ID, 'Alice Ferreira')
const BOB = userRef(BOB_ID, 'Beatriz Bastos')

describe('admin changes routes', () => {
  describe('authentication and role', () => {
    it('answers 401 to anonymous requests before validation', async () => {
      const { get } = createAdminUsersApp({ adminUserRepository: unreachableAdminUserRepository })

      const result = await get(`${PATH}?page=0&kind=BAD`, { cookie: null })

      expect(result.status).toBe(401)
      expect(result.body).toEqual(UNAUTHORIZED_BODY)
    })

    for (const role of ['USER', 'ADMIN'] as const) {
      it(`answers 403 to a signed-in ${role} before validation`, async () => {
        const { get } = createAdminUsersApp({ role, adminUserRepository: unreachableAdminUserRepository })

        const result = await get(`${PATH}?page=0&kind=BAD`)

        expect(result.status).toBe(403)
        expect(result.body).toEqual(FORBIDDEN_BODY)
      })
    }
  })

  describe('GET /v1/admin/changes', () => {
    it('lists global entries newest first with target user, actor and kind payloads', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers(), changes: fixtureChanges() })

      const result = await get(PATH)

      expect(result.status).toBe(200)
      expect(result.body).toEqual({
        changes: [
          {
            id: 'change-tie-b',
            user: BOB,
            changedBy: ACTOR,
            kind: 'ROLE',
            fromRole: 'USER',
            toRole: 'ADMIN',
            createdAt: createdAt(5).toISOString(),
          },
          {
            id: 'change-tie-a',
            user: ALICE,
            changedBy: ACTOR,
            kind: 'ROLE',
            fromRole: 'ADMIN',
            toRole: 'USER',
            createdAt: createdAt(5).toISOString(),
          },
          {
            id: 'change-occurrence',
            user: BOB,
            changedBy: ACTOR,
            kind: 'OCCURRENCE_SCOPE',
            action: 'REVOKE',
            occurrenceId: 587177,
            occurrenceYear: 2025,
            occurrence: { id: 587177, year: 2025, acronym: 'BD', name: 'Bases de Dados' },
            createdAt: createdAt(4).toISOString(),
          },
          {
            id: 'change-course',
            user: ALICE,
            changedBy: OTHER_ACTOR,
            kind: 'COURSE_SCOPE',
            action: 'GRANT',
            courseId: 22841,
            course: {
              id: 22841,
              acronym: 'L.EIC',
              name: 'Licenciatura em Engenharia Informática e Computação',
            },
            createdAt: createdAt(3).toISOString(),
          },
          {
            id: 'change-role-old',
            user: ALICE,
            changedBy: ACTOR,
            kind: 'ROLE',
            fromRole: 'USER',
            toRole: 'ADMIN',
            createdAt: createdAt(2).toISOString(),
          },
        ],
        page: 1,
        pageSize: 20,
        total: 5,
        totalPages: 1,
      })
    })

    it('returns a null course label for missing catalog courses without adding course fields to roles', async () => {
      const { get } = createAdminUsersApp({
        users: fixtureUsers(),
        changes: [
          ...fixtureChanges(),
          {
            id: 'change-missing-course',
            userId: BOB_ID,
            changedById: ACTOR_ID,
            kind: 'COURSE_SCOPE',
            action: 'REVOKE',
            courseId: 999999999,
            createdAt: createdAt(6),
          },
        ],
      })

      const result = await get(PATH)

      expect(result.status).toBe(200)
      const changes = (result.body as { changes: Array<Record<string, unknown>> }).changes
      expect(changes.find((change) => change.id === 'change-missing-course')).toEqual({
        id: 'change-missing-course',
        user: BOB,
        changedBy: ACTOR,
        kind: 'COURSE_SCOPE',
        action: 'REVOKE',
        courseId: 999999999,
        course: null,
        createdAt: createdAt(6).toISOString(),
      })
      expect(changes.find((change) => change.id === 'change-role-old')).not.toHaveProperty('course')
    })

    it('returns a null occurrence label for missing or wrong-year pairs without adding it to other kinds', async () => {
      const { get } = createAdminUsersApp({
        users: fixtureUsers(),
        changes: [
          ...fixtureChanges(),
          {
            id: 'change-missing-occurrence',
            userId: BOB_ID,
            changedById: ACTOR_ID,
            kind: 'OCCURRENCE_SCOPE',
            action: 'GRANT',
            occurrenceId: 999999999,
            occurrenceYear: 2025,
            createdAt: createdAt(7),
          },
          {
            id: 'change-wrong-year-occurrence',
            userId: BOB_ID,
            changedById: ACTOR_ID,
            kind: 'OCCURRENCE_SCOPE',
            action: 'GRANT',
            occurrenceId: 587177,
            occurrenceYear: 2024,
            createdAt: createdAt(8),
          },
        ],
      })

      const result = await get(PATH)

      expect(result.status).toBe(200)
      const changes = (result.body as { changes: Array<Record<string, unknown>> }).changes
      expect(changes.find((change) => change.id === 'change-missing-occurrence')).toEqual({
        id: 'change-missing-occurrence',
        user: BOB,
        changedBy: ACTOR,
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: 999999999,
        occurrenceYear: 2025,
        occurrence: null,
        createdAt: createdAt(7).toISOString(),
      })
      expect(changes.find((change) => change.id === 'change-wrong-year-occurrence')).toEqual({
        id: 'change-wrong-year-occurrence',
        user: BOB,
        changedBy: ACTOR,
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: 587177,
        occurrenceYear: 2024,
        occurrence: null,
        createdAt: createdAt(8).toISOString(),
      })
      expect(changes.find((change) => change.id === 'change-course')).not.toHaveProperty('occurrence')
      expect(changes.find((change) => change.id === 'change-role-old')).not.toHaveProperty('occurrence')
    })

    it('forwards userId, changedById, kind and action filters', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers(), changes: fixtureChanges() })

      const byUser = await get(`${PATH}?userId=${ALICE_ID}`)
      expect(byUser.status).toBe(200)
      expect((byUser.body as { changes: unknown[]; pageSize: number }).changes).toEqual([
        expect.objectContaining({ id: 'change-tie-a' }),
        expect.objectContaining({ id: 'change-course' }),
        expect.objectContaining({ id: 'change-role-old' }),
      ])
      expect(byUser.body).toMatchObject({ page: 1, pageSize: 20, total: 3, totalPages: 1 })

      const byActor = await get(`${PATH}?changedById=${OTHER_ACTOR_ID}`)
      expect(byActor.status).toBe(200)
      expect(byActor.body).toMatchObject({
        changes: [expect.objectContaining({ id: 'change-course' })],
        total: 1,
      })

      const byKinds = await get(`${PATH}?kind=ROLE,OCCURRENCE_SCOPE`)
      expect(byKinds.status).toBe(200)
      expect((byKinds.body as { changes: Array<{ id: string }> }).changes.map((change) => change.id)).toEqual([
        'change-tie-b',
        'change-tie-a',
        'change-occurrence',
        'change-role-old',
      ])

      const grants = await get(`${PATH}?action=GRANT`)
      expect(grants.status).toBe(200)
      expect((grants.body as { changes: Array<{ id: string }> }).changes.map((change) => change.id)).toEqual([
        'change-course',
      ])

      const combined = await get(
        `${PATH}?userId=${ALICE_ID}&changedById=${OTHER_ACTOR_ID}&kind=COURSE_SCOPE&action=GRANT`,
      )
      expect(combined.status).toBe(200)
      expect(combined.body).toMatchObject({
        changes: [expect.objectContaining({ id: 'change-course' })],
        total: 1,
        totalPages: 1,
      })

      const contradictory = await get(`${PATH}?kind=ROLE&action=GRANT`)
      expect(contradictory.status).toBe(200)
      expect(contradictory.body).toEqual({
        changes: [],
        page: 1,
        pageSize: 20,
        total: 0,
        totalPages: 0,
      })
    })

    it('returns empty pages for unknown user filters without 404', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers(), changes: fixtureChanges() })

      for (const query of ['userId=999999999', `changedById=up209999999`]) {
        const result = await get(`${PATH}?${query}`)

        expect(result.status).toBe(200)
        expect(result.body).toEqual({
          changes: [],
          page: 1,
          pageSize: 20,
          total: 0,
          totalPages: 0,
        })
      }
    })

    it('paginates the global entries and returns the requested page metadata', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers(), changes: fixtureChanges() })

      const second = await get(`${PATH}?page=2&page_size=2`)

      expect(second.status).toBe(200)
      expect(second.body).toMatchObject({
        changes: [
          expect.objectContaining({ id: 'change-occurrence' }),
          expect.objectContaining({ id: 'change-course' }),
        ],
        page: 2,
        pageSize: 2,
        total: 5,
        totalPages: 3,
      })

      const beyond = await get(`${PATH}?page=4&page_size=2`)
      expect(beyond.status).toBe(200)
      expect(beyond.body).toEqual({
        changes: [],
        page: 4,
        pageSize: 2,
        total: 5,
        totalPages: 3,
      })
    })

    it('answers 422 for malformed query parameters', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers(), changes: fixtureChanges() })

      for (const query of [
        'page=0',
        'page=abc',
        'page_size=0',
        'page_size=101',
        'page_size=1.5',
        'userId=',
        'changedById=',
        'kind=',
        'kind=ROLE,ROOT',
        'kind=role',
        'action=',
        'action=APPROVE',
      ]) {
        const result = await get(`${PATH}?${query}`)

        expect(result.status).toBe(422)
        expect(result.body).toEqual(VALIDATION_ERROR_BODY)
      }
    })
  })
})
