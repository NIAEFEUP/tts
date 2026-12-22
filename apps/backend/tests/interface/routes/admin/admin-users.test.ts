import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import type { AdminUser, AdminUserRepository } from '@/domain/ports/admin-user.repository'
import { FORBIDDEN_BODY, UNAUTHORIZED_BODY, VALIDATION_ERROR_BODY } from '../support/http-test-utils'
import { TEST_SESSION_TOKEN } from '../support/auth-test-utils'
import {
  createAdminUsersApp,
  createFakeAdminRepository,
  createFakeAdminUserRepository,
  unreachableAdminUserRepository as unreachable,
  type FakeAdminChange,
} from '../support/admin-test-utils'

const LIST = '/v1/admin/users'
const rolePath = (id: string) => `${LIST}/${id}/role`
const changesPath = (id: string) => `${LIST}/${id}/changes`
const scopesPath = (id: string) => `${LIST}/${id}/scopes`
const courseScopePath = (id: string, courseId: number) => `${LIST}/${id}/courses/${courseId}`
const occurrenceScopePath = (id: string, occurrenceId: number, occurrenceYear: number) =>
  `${LIST}/${id}/occurrences/${occurrenceId}/${occurrenceYear}`

const createdAt = (day: number) => new Date(`2026-01-${String(day).padStart(2, '0')}T12:00:00.000Z`)

// The signed-in session user created by `createAdminUsersApp` for SUPERUSER.
const ACTOR_ID = 'up202012345'

function makeUser(id: string, name: string, overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id,
    name,
    email: `${id}@up.pt`,
    role: 'USER',
    createdAt: createdAt(1),
    ...overrides,
  }
}

function fixtureUsers(): AdminUser[] {
  return [
    makeUser(ACTOR_ID, 'Ana Silva', { role: 'SUPERUSER', email: 'up202012345@up.pt' }),
    makeUser('202300001', 'Carlos Costa'),
    makeUser('202300002', 'Beatriz Bastos'),
    makeUser('202300003', 'Daniela Dias'),
  ]
}

function listedUser(user: AdminUser, scopeCounts = { courses: 0, occurrences: 0 }) {
  return { ...user, createdAt: user.createdAt.toISOString(), scopeCounts }
}

function fixtureUsersWithAdminTarget(): AdminUser[] {
  return fixtureUsers().map((user) => (user.id === '202300001' ? { ...user, role: 'ADMIN' } : user))
}

function errorCode(body: unknown): string {
  return (body as { code: string }).code
}

// A repository that fails if it is reached: auth/role guards must stop first.

describe('admin user routes', () => {
  describe('authentication and role', () => {
    const endpoints = [
      ['list', 'GET', LIST],
      ['change role', 'PATCH', rolePath('202300001')],
      ['list changes', 'GET', changesPath('202300001')],
      ['list scopes', 'GET', scopesPath('202300001')],
      ['grant course scope', 'PUT', courseScopePath('202300001', 22841)],
      ['revoke course scope', 'DELETE', courseScopePath('202300001', 22841)],
      ['grant occurrence scope', 'PUT', occurrenceScopePath('202300001', 587177, 2025)],
      ['revoke occurrence scope', 'DELETE', occurrenceScopePath('202300001', 587177, 2025)],
    ] as const

    for (const [name, method, path] of endpoints) {
      it(`answers 401 to an anonymous ${name} request`, async () => {
        const { request } = createAdminUsersApp({ adminUserRepository: unreachable })
        const result = await request(path, {
          method,
          cookie: null,
          body: method === 'PATCH' ? { role: 'ADMIN' } : undefined,
        })

        expect(result.status).toBe(401)
        expect(result.body).toEqual(UNAUTHORIZED_BODY)
      })

      for (const role of ['USER', 'ADMIN'] as const) {
        it(`answers 403 to a signed-in ${role} ${name} request`, async () => {
          const { request } = createAdminUsersApp({ role, adminUserRepository: unreachable })
          const result = await request(path, {
            method,
            body: method === 'PATCH' ? { role: 'ADMIN' } : undefined,
          })

          expect(result.status).toBe(403)
          expect(result.body).toEqual(FORBIDDEN_BODY)
        })
      }
    }

    it('answers 403 before validation to non-superusers sending invalid input', async () => {
      for (const role of ['USER', 'ADMIN'] as const) {
        const { get, patch, put, del } = createAdminUsersApp({ role, adminUserRepository: unreachable })

        for (const result of [
          await get(`${LIST}?page=0`),
          await patch(rolePath('202300001'), { body: { role: 'OWNER' } }),
          await get(`${changesPath('202300001')}?page=0`),
          await get(scopesPath('missing')),
          await put(courseScopePath('202300001', 0)),
          await del(occurrenceScopePath('202300001', 0, 0)),
        ]) {
          expect(result.status).toBe(403)
          expect(result.body).toEqual(FORBIDDEN_BODY)
        }
      }
    })

    it('answers 401 before validation to anonymous callers sending invalid input', async () => {
      const { get, request, put } = createAdminUsersApp({ adminUserRepository: unreachable })

      for (const result of [
        await request(`${LIST}?page=0`, { cookie: null }),
        await request(rolePath('202300001'), { method: 'PATCH', cookie: null, body: { role: 'OWNER' } }),
        await get(`${changesPath('202300001')}?page=0`, { cookie: null }),
        await request(scopesPath('missing'), { cookie: null }),
        await put(courseScopePath('202300001', 0), { cookie: null }),
      ]) {
        expect(result.status).toBe(401)
        expect(result.body).toEqual(UNAUTHORIZED_BODY)
      }
    })
  })

  describe('GET /v1/admin/users', () => {
    it('lists users ordered by name with pagination and ISO timestamps', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await get(`${LIST}?page=1&page_size=2`)

      expect(result.status).toBe(200)
      expect(result.body).toEqual({
        users: [listedUser(fixtureUsers()[0]!), listedUser(fixtureUsers()[2]!)],
        page: 1,
        pageSize: 2,
        total: 4,
        totalPages: 2,
      })
    })

    it('answers 422 for invalid pagination parameters', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers() })

      for (const query of [
        'page=0',
        'page=abc',
        'page_size=0',
        'page_size=101',
        'page_size=1.5',
        'roles=ADMIN,ROOT',
        'roles=',
      ]) {
        const result = await get(`${LIST}?${query}`)

        expect(result.status).toBe(422)
        expect(result.body).toEqual(VALIDATION_ERROR_BODY)
      }
    })

    it('forwards the search term and pagination to the second page', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await get(`${LIST}?page=2&page_size=1&search=A`)

      expect(result.status).toBe(200)
      expect(result.body).toEqual({
        users: [listedUser(fixtureUsers()[2]!)],
        page: 2,
        pageSize: 1,
        total: 4,
        totalPages: 4,
      })

      const filtered = await get(`${LIST}?page=1&page_size=1&search=costa`)

      expect(filtered.status).toBe(200)
      expect(filtered.body).toEqual({
        users: [listedUser(fixtureUsers()[1]!)],
        page: 1,
        pageSize: 1,
        total: 1,
        totalPages: 1,
      })
    })

    it('filters users by one or more roles', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsersWithAdminTarget() })

      const result = await get(`${LIST}?roles=ADMIN,SUPERUSER`)

      expect(result.status).toBe(200)
      expect(result.body).toEqual({
        users: [listedUser(fixtureUsers()[0]!), listedUser({ ...fixtureUsers()[1]!, role: 'ADMIN' })],
        page: 1,
        pageSize: 20,
        total: 2,
        totalPages: 1,
      })
    })

    it('includes each user scope counts in the list response', async () => {
      const { get } = createAdminUsersApp({
        users: fixtureUsers(),
        courseScopes: { '202300001': [22841, 22842] },
        occurrenceScopes: { [ACTOR_ID]: [{ id: 587177, year: 2025 }] },
      })

      const result = await get(`${LIST}?page=1&page_size=20`)

      expect(result.status).toBe(200)
      expect(
        (result.body as { users: Array<{ id: string; scopeCounts: unknown }> }).users.map((user) => ({
          id: user.id,
          scopeCounts: user.scopeCounts,
        })),
      ).toEqual([
        { id: ACTOR_ID, scopeCounts: { courses: 0, occurrences: 1 } },
        { id: '202300002', scopeCounts: { courses: 0, occurrences: 0 } },
        { id: '202300001', scopeCounts: { courses: 2, occurrences: 0 } },
        { id: '202300003', scopeCounts: { courses: 0, occurrences: 0 } },
      ])
    })
  })

  describe('PATCH /v1/admin/users/:id/role', () => {
    it('promotes another user and writes the audit row with the signed-in actor', async () => {
      const { patch, store } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await patch(rolePath('202300001'), { body: { role: 'ADMIN' } })

      expect(result.status).toBe(200)
      expect(result.body).toMatchObject({
        id: '202300001',
        name: 'Carlos Costa',
        role: 'ADMIN',
        createdAt: createdAt(1).toISOString(),
      })
      expect(store.users.find((user) => user.id === '202300001')?.role).toBe('ADMIN')
      expect(store.changes).toHaveLength(1)
      expect(store.changes[0]).toMatchObject({
        userId: '202300001',
        changedById: ACTOR_ID,
        kind: 'ROLE',
        fromRole: 'USER',
        toRole: 'ADMIN',
      })
    })

    it('demotes a superuser to USER', async () => {
      const users = fixtureUsers()
      users.push(makeUser('202300004', 'Eva Esteves', { role: 'SUPERUSER' }))
      const { patch, store } = createAdminUsersApp({ users })

      const result = await patch(rolePath('202300004'), { body: { role: 'USER' } })

      expect(result.status).toBe(200)
      expect((result.body as { role: string }).role).toBe('USER')
      expect(store.changes[0]).toMatchObject({
        userId: '202300004',
        kind: 'ROLE',
        fromRole: 'SUPERUSER',
        toRole: 'USER',
      })
    })

    it('answers 422 for an unknown role', async () => {
      const { patch } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await patch(rolePath('202300001'), { body: { role: 'OWNER' } })

      expect(result.status).toBe(422)
      expect(result.body).toEqual(VALIDATION_ERROR_BODY)
    })

    it('answers 404 for an unknown user', async () => {
      const { patch } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await patch(rolePath('missing'), { body: { role: 'ADMIN' } })

      expect(result.status).toBe(404)
      expect(result.body).toEqual({ error: 'User missing not found', code: 'user-not-found' })
    })

    it('rejects changing the signed-in superuser own role with 403', async () => {
      const { patch, store } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await patch(rolePath(ACTOR_ID), { body: { role: 'ADMIN' } })

      expect(result.status).toBe(403)
      expect(errorCode(result.body)).toBe('cannot-change-own-role')
      expect(store.users.find((user) => user.id === ACTOR_ID)?.role).toBe('SUPERUSER')
      expect(store.changes).toHaveLength(0)
    })

    it('rejects setting a role the user already has with 409', async () => {
      const { patch, store } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await patch(rolePath('202300001'), { body: { role: 'USER' } })

      expect(result.status).toBe(409)
      expect(errorCode(result.body)).toBe('role-unchanged')
      expect(store.changes).toHaveLength(0)
    })

    it('rejects demoting the last superuser with 409', async () => {
      const repository: AdminUserRepository = {
        ...createFakeAdminUserRepository({
          users: [],
          changes: [],
          courseScopes: {},
          occurrenceScopes: {},
        }),
        changeRole: async () => ({ kind: 'last-superuser' }),
      }
      const { patch } = createAdminUsersApp({ adminUserRepository: repository })

      const result = await patch(rolePath('202300001'), { body: { role: 'USER' } })

      expect(result.status).toBe(409)
      expect(errorCode(result.body)).toBe('last-superuser')
    })
  })

  describe('GET /v1/admin/users/:id/changes', () => {
    it('lists role and scope changes newest first with actor and payload', async () => {
      const changes: FakeAdminChange[] = [
        {
          id: 'change-old',
          userId: '202300001',
          changedById: ACTOR_ID,
          kind: 'ROLE',
          fromRole: 'USER',
          toRole: 'ADMIN',
          createdAt: createdAt(2),
        },
        {
          id: 'change-course',
          userId: '202300001',
          changedById: ACTOR_ID,
          kind: 'COURSE_SCOPE',
          action: 'GRANT',
          courseId: 22841,
          createdAt: createdAt(3),
        },
        {
          id: 'change-occurrence',
          userId: '202300001',
          changedById: ACTOR_ID,
          kind: 'OCCURRENCE_SCOPE',
          action: 'REVOKE',
          occurrenceId: 587177,
          occurrenceYear: 2025,
          createdAt: createdAt(4),
        },
        {
          id: 'change-other',
          userId: '202300002',
          changedById: ACTOR_ID,
          kind: 'ROLE',
          fromRole: 'USER',
          toRole: 'ADMIN',
          createdAt: createdAt(5),
        },
      ]
      const { get } = createAdminUsersApp({ users: fixtureUsers(), changes })

      const result = await get(changesPath('202300001'))

      expect(result.status).toBe(200)
      expect(result.body).toEqual({
        changes: [
          {
            id: 'change-occurrence',
            changedBy: { id: ACTOR_ID, name: 'Ana Silva' },
            kind: 'OCCURRENCE_SCOPE',
            action: 'REVOKE',
            occurrenceId: 587177,
            occurrenceYear: 2025,
            createdAt: createdAt(4).toISOString(),
          },
          {
            id: 'change-course',
            changedBy: { id: ACTOR_ID, name: 'Ana Silva' },
            kind: 'COURSE_SCOPE',
            action: 'GRANT',
            courseId: 22841,
            createdAt: createdAt(3).toISOString(),
          },
          {
            id: 'change-old',
            changedBy: { id: ACTOR_ID, name: 'Ana Silva' },
            kind: 'ROLE',
            fromRole: 'USER',
            toRole: 'ADMIN',
            createdAt: createdAt(2).toISOString(),
          },
        ],
        page: 1,
        pageSize: 20,
        total: 3,
        totalPages: 1,
      })
    })

    it('paginates changes and rejects invalid pagination parameters', async () => {
      const changes: FakeAdminChange[] = [
        {
          id: 'change-old',
          userId: '202300001',
          changedById: ACTOR_ID,
          kind: 'ROLE',
          fromRole: 'USER',
          toRole: 'ADMIN',
          createdAt: createdAt(2),
        },
        {
          id: 'change-new',
          userId: '202300001',
          changedById: ACTOR_ID,
          kind: 'ROLE',
          fromRole: 'ADMIN',
          toRole: 'SUPERUSER',
          createdAt: createdAt(3),
        },
      ]
      const { get } = createAdminUsersApp({ users: fixtureUsers(), changes })

      const second = await get(`${changesPath('202300001')}?page=2&page_size=1`)
      expect(second.status).toBe(200)
      expect(second.body).toMatchObject({
        changes: [{ id: 'change-old' }],
        page: 2,
        pageSize: 1,
        total: 2,
        totalPages: 2,
      })

      const invalid = await get(`${changesPath('202300001')}?page_size=101`)
      expect(invalid.status).toBe(422)
      expect(invalid.body).toEqual(VALIDATION_ERROR_BODY)
    })

    it('answers 404 for an unknown user', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await get(changesPath('missing'))

      expect(result.status).toBe(404)
      expect(result.body).toEqual({ error: 'User missing not found', code: 'user-not-found' })
    })
  })

  describe('user scopes', () => {
    it('lists the courses and occurrences scoped to a user', async () => {
      const adminRepository = createFakeAdminRepository({
        courseScopes: { '202300001': [22841] },
        occurrenceScopes: { '202300001': [{ id: 587177, year: 2025 }] },
      })
      const { get } = createAdminUsersApp({
        users: fixtureUsersWithAdminTarget(),
        adminRepository,
      })

      const result = await get(scopesPath('202300001'))

      expect(result.status).toBe(200)
      expect(result.body).toMatchObject({
        courses: [{ id: 22841, acronym: 'L.EIC' }],
        occurrences: [{ id: 587177, year: 2025, acronym: 'BD', name: 'Bases de Dados' }],
      })
    })

    it('answers 404 for scopes of an unknown user', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await get(scopesPath('missing'))

      expect(result.status).toBe(404)
      expect(result.body).toEqual({ error: 'User missing not found', code: 'user-not-found' })
    })

    it('grants, reads and revokes a course scope, recording each change', async () => {
      const { get, put, del, store } = createAdminUsersApp({ users: fixtureUsersWithAdminTarget() })

      const granted = await put(courseScopePath('202300001', 22841))
      expect(granted.status).toBe(204)
      expect(store.courseScopes).toEqual({ '202300001': [22841] })
      expect(store.changes[0]).toMatchObject({
        userId: '202300001',
        changedById: ACTOR_ID,
        kind: 'COURSE_SCOPE',
        action: 'GRANT',
        courseId: 22841,
      })
      expect((await get(scopesPath('202300001'))).body).toMatchObject({ courses: [{ id: 22841 }], occurrences: [] })

      const revoked = await del(courseScopePath('202300001', 22841))
      expect(revoked.status).toBe(204)
      expect(store.courseScopes).toEqual({})
      expect(store.changes[1]).toMatchObject({
        kind: 'COURSE_SCOPE',
        action: 'REVOKE',
        courseId: 22841,
      })
      expect((await get(scopesPath('202300001'))).body).toMatchObject({ courses: [], occurrences: [] })
    })

    it('grants, reads and revokes an occurrence scope, recording each change', async () => {
      const { get, put, del, store } = createAdminUsersApp({ users: fixtureUsersWithAdminTarget() })

      const granted = await put(occurrenceScopePath('202300001', 587177, 2025))
      expect(granted.status).toBe(204)
      expect(store.occurrenceScopes).toEqual({ '202300001': [{ id: 587177, year: 2025 }] })
      expect(store.changes[0]).toMatchObject({
        userId: '202300001',
        changedById: ACTOR_ID,
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: 587177,
        occurrenceYear: 2025,
      })
      expect((await get(scopesPath('202300001'))).body).toMatchObject({
        courses: [],
        occurrences: [{ id: 587177, year: 2025 }],
      })

      const revoked = await del(occurrenceScopePath('202300001', 587177, 2025))
      expect(revoked.status).toBe(204)
      expect(store.occurrenceScopes).toEqual({})
      expect(store.changes[1]).toMatchObject({
        kind: 'OCCURRENCE_SCOPE',
        action: 'REVOKE',
        occurrenceId: 587177,
        occurrenceYear: 2025,
      })
      expect((await get(scopesPath('202300001'))).body).toMatchObject({ courses: [], occurrences: [] })
    })

    it('rejects granting a scope to a USER with 409', async () => {
      const { put, store } = createAdminUsersApp({ users: fixtureUsers() })

      const course = await put(courseScopePath('202300001', 22841))
      expect(course.status).toBe(409)
      expect(errorCode(course.body)).toBe('user-not-admin')

      const occurrence = await put(occurrenceScopePath('202300001', 587177, 2025))
      expect(occurrence.status).toBe(409)
      expect(errorCode(occurrence.body)).toBe('user-not-admin')
      expect(store.changes).toHaveLength(0)
    })

    it('answers 404 for unknown course and occurrence scope grants without writing changes', async () => {
      const { put, store } = createAdminUsersApp({ users: fixtureUsersWithAdminTarget() })

      const course = await put(courseScopePath('202300001', 999999))
      expect(course.status).toBe(404)
      expect(course.body).toEqual({ error: 'Course 999999 not found', code: 'course-not-found' })

      const occurrence = await put(occurrenceScopePath('202300001', 999999, 2025))
      expect(occurrence.status).toBe(404)
      expect(occurrence.body).toEqual({
        error: 'Occurrence 999999/2025 not found',
        code: 'occurrence-not-found',
      })
      expect(store.changes).toHaveLength(0)
    })
  })

  // Regression #1135: Elysia 1.4.32 applies schema defaults to Bun's
  // non-configurable request.params when served through Bun.serve, throwing
  // 500 on every route with a numeric path param. `app.handle()` bypasses that
  // adapter path, so these cases must start a real listener and use fetch.
  // https://github.com/NIAEFEUP/tts/issues/1135
  describe('regression #1135', () => {
    let servedApp: ReturnType<typeof createAdminUsersApp>['app']
    let baseUrl = ''
    let store: ReturnType<typeof createAdminUsersApp>['store']

    beforeAll(() => {
      const created = createAdminUsersApp({ users: fixtureUsersWithAdminTarget() })
      servedApp = created.app
      store = created.store
      servedApp.listen(0)
      baseUrl = `http://localhost:${servedApp.server!.port}`
    })

    afterAll(() => {
      servedApp.stop()
    })

    it('regression #1135: grants and revokes course and occurrence scopes through Bun.serve', async () => {
      const headers = { cookie: `session=${TEST_SESSION_TOKEN}` }
      const paths = [
        courseScopePath('202300001', 22841),
        courseScopePath('202300001', 22841),
        occurrenceScopePath('202300001', 587177, 2025),
        occurrenceScopePath('202300001', 587177, 2025),
      ]
      const methods = ['PUT', 'DELETE', 'PUT', 'DELETE'] as const

      for (const [index, path] of paths.entries()) {
        const response = await fetch(`${baseUrl}${path}`, { method: methods[index], headers })
        expect(response.status).toBe(204)
      }

      expect(store.courseScopes).toEqual({})
      expect(store.occurrenceScopes).toEqual({})
      expect(store.changes.map((change) => change.kind)).toEqual([
        'COURSE_SCOPE',
        'COURSE_SCOPE',
        'OCCURRENCE_SCOPE',
        'OCCURRENCE_SCOPE',
      ])
    })

    it('regression #1135: rejects a non-numeric path param with 422', async () => {
      const response = await fetch(`${baseUrl}${courseScopePath('202300001', 22841).replace('22841', 'abc')}`, {
        method: 'PUT',
        headers: { cookie: `session=${TEST_SESSION_TOKEN}` },
      })

      expect(response.status).toBe(422)
      expect(await response.json()).toEqual(VALIDATION_ERROR_BODY)
    })
  })
})
