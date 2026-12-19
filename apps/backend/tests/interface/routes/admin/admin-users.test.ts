import { describe, expect, it } from 'bun:test'

import type { AdminUser, AdminUserRepository } from '@/domain/ports/admin-user.repository'
import { FORBIDDEN_BODY, UNAUTHORIZED_BODY, VALIDATION_ERROR_BODY } from '../support/http-test-utils'
import { createAdminUsersApp, createFakeAdminUserRepository, type FakeRoleChange } from '../support/admin-test-utils'

const LIST = '/v1/admin/users'
const rolePath = (id: string) => `${LIST}/${id}/role`
const roleChangesPath = (id: string) => `${LIST}/${id}/role-changes`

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

function errorCode(body: unknown): string {
  return (body as { code: string }).code
}

// A repository that fails if it is reached: auth/role guards must stop first.
const unreachable: AdminUserRepository = {
  async list() {
    throw new Error('the repository must not be called')
  },
  async changeRole() {
    throw new Error('the repository must not be called')
  },
  async listRoleChanges() {
    throw new Error('the repository must not be called')
  },
}

describe('admin user routes', () => {
  describe('authentication and role', () => {
    const endpoints = [
      ['list', 'GET', LIST],
      ['change role', 'PATCH', rolePath('202300001')],
      ['role changes', 'GET', roleChangesPath('202300001')],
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
        const { get, patch } = createAdminUsersApp({ role, adminUserRepository: unreachable })

        for (const result of [
          await get(`${LIST}?page=0`),
          await patch(rolePath('202300001'), { body: { role: 'OWNER' } }),
          await get(`${roleChangesPath('202300001')}?page=0`),
        ]) {
          expect(result.status).toBe(403)
          expect(result.body).toEqual(FORBIDDEN_BODY)
        }
      }
    })

    it('answers 401 before validation to anonymous callers sending invalid input', async () => {
      const { get, request } = createAdminUsersApp({ adminUserRepository: unreachable })

      for (const result of [
        await request(`${LIST}?page=0`, { cookie: null }),
        await request(rolePath('202300001'), { method: 'PATCH', cookie: null, body: { role: 'OWNER' } }),
        await get(`${roleChangesPath('202300001')}?page=0`, { cookie: null }),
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
        users: [
          { ...fixtureUsers()[0], createdAt: createdAt(1).toISOString() },
          { ...fixtureUsers()[2], createdAt: createdAt(1).toISOString() },
        ],
        page: 1,
        pageSize: 2,
        total: 4,
        totalPages: 2,
      })
    })

    it('answers 422 for invalid pagination parameters', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers() })

      for (const query of ['page=0', 'page=abc', 'page_size=0', 'page_size=101', 'page_size=1.5']) {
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
        users: [{ ...fixtureUsers()[2], createdAt: createdAt(1).toISOString() }],
        page: 2,
        pageSize: 1,
        total: 4,
        totalPages: 4,
      })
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
      expect(store.roleChanges).toHaveLength(1)
      expect(store.roleChanges[0]).toMatchObject({
        userId: '202300001',
        changedById: ACTOR_ID,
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
      expect(store.roleChanges[0]).toMatchObject({
        userId: '202300004',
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
      expect(store.roleChanges).toHaveLength(0)
    })

    it('rejects setting a role the user already has with 409', async () => {
      const { patch, store } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await patch(rolePath('202300001'), { body: { role: 'USER' } })

      expect(result.status).toBe(409)
      expect(errorCode(result.body)).toBe('role-unchanged')
      expect(store.roleChanges).toHaveLength(0)
    })

    it('rejects demoting the last superuser with 409', async () => {
      const repository: AdminUserRepository = {
        ...createFakeAdminUserRepository({ users: [], roleChanges: [] }),
        changeRole: async () => ({ kind: 'last-superuser' }),
      }
      const { patch } = createAdminUsersApp({ adminUserRepository: repository })

      const result = await patch(rolePath('202300001'), { body: { role: 'USER' } })

      expect(result.status).toBe(409)
      expect(errorCode(result.body)).toBe('last-superuser')
    })
  })

  describe('GET /v1/admin/users/:id/role-changes', () => {
    it('lists the user role changes newest first with actor and roles', async () => {
      const roleChanges: FakeRoleChange[] = [
        {
          id: 'change-old',
          userId: '202300001',
          changedById: ACTOR_ID,
          fromRole: 'USER',
          toRole: 'ADMIN',
          createdAt: createdAt(2),
        },
        {
          id: 'change-new',
          userId: '202300001',
          changedById: ACTOR_ID,
          fromRole: 'ADMIN',
          toRole: 'SUPERUSER',
          createdAt: createdAt(3),
        },
        {
          id: 'change-other',
          userId: '202300002',
          changedById: ACTOR_ID,
          fromRole: 'USER',
          toRole: 'ADMIN',
          createdAt: createdAt(4),
        },
      ]
      const { get } = createAdminUsersApp({ users: fixtureUsers(), roleChanges })

      const result = await get(roleChangesPath('202300001'))

      expect(result.status).toBe(200)
      expect(result.body).toEqual({
        changes: [
          {
            id: 'change-new',
            changedBy: { id: ACTOR_ID, name: 'Ana Silva' },
            fromRole: 'ADMIN',
            toRole: 'SUPERUSER',
            createdAt: createdAt(3).toISOString(),
          },
          {
            id: 'change-old',
            changedBy: { id: ACTOR_ID, name: 'Ana Silva' },
            fromRole: 'USER',
            toRole: 'ADMIN',
            createdAt: createdAt(2).toISOString(),
          },
        ],
        page: 1,
        pageSize: 20,
        total: 2,
        totalPages: 1,
      })
    })

    it('paginates role changes and rejects invalid pagination parameters', async () => {
      const roleChanges: FakeRoleChange[] = [
        {
          id: 'change-old',
          userId: '202300001',
          changedById: ACTOR_ID,
          fromRole: 'USER',
          toRole: 'ADMIN',
          createdAt: createdAt(2),
        },
        {
          id: 'change-new',
          userId: '202300001',
          changedById: ACTOR_ID,
          fromRole: 'ADMIN',
          toRole: 'SUPERUSER',
          createdAt: createdAt(3),
        },
      ]
      const { get } = createAdminUsersApp({ users: fixtureUsers(), roleChanges })

      const second = await get(`${roleChangesPath('202300001')}?page=2&page_size=1`)
      expect(second.status).toBe(200)
      expect(second.body).toMatchObject({
        changes: [{ id: 'change-old' }],
        page: 2,
        pageSize: 1,
        total: 2,
        totalPages: 2,
      })

      const invalid = await get(`${roleChangesPath('202300001')}?page_size=101`)
      expect(invalid.status).toBe(422)
      expect(invalid.body).toEqual(VALIDATION_ERROR_BODY)
    })

    it('answers 404 for an unknown user', async () => {
      const { get } = createAdminUsersApp({ users: fixtureUsers() })

      const result = await get(roleChangesPath('missing'))

      expect(result.status).toBe(404)
      expect(result.body).toEqual({ error: 'User missing not found', code: 'user-not-found' })
    })
  })
})
