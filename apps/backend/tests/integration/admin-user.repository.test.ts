import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import { db } from '@/infrastructure/database/prisma'
import { createPrismaAdminUserRepository } from '@/infrastructure/database/repositories/prisma-admin-user.repository'

import { deleteTestUsers, describeDb } from './support/db-test-utils'

// Exercises the Prisma admin-user repository against real PostgreSQL: search
// and pagination semantics, the transactional role update + audit insert, the
// last-superuser guard under concurrent demotions, and audit ordering. Needs a
// seeded database; run with `bun run test:db`.
const ACTOR_ID = '900300001'
const TARGET_ID = '900300002'
const OTHER_TARGET_ID = '900300003'
const SEARCH_ALPHA_ID = '900300010'
const SEARCH_BETA_ID = '900300011'
const SEARCH_GAMMA_ID = '900300012'
const TIE_A_ID = '900300020'
const TIE_B_ID = '900300021'
const ESCAPE_UNDER_ID = '900300030'
const ESCAPE_UNDER_DECOY_ID = '900300031'
const ESCAPE_BACKSLASH_ID = '900300032'
const ESCAPE_PLAIN_ID = '900300033'
const MISSING_ACTOR_ID = '900300099'
const TEST_IDS = [
  ACTOR_ID,
  TARGET_ID,
  OTHER_TARGET_ID,
  SEARCH_ALPHA_ID,
  SEARCH_BETA_ID,
  SEARCH_GAMMA_ID,
  TIE_A_ID,
  TIE_B_ID,
  ESCAPE_UNDER_ID,
  ESCAPE_UNDER_DECOY_ID,
  ESCAPE_BACKSLASH_ID,
  ESCAPE_PLAIN_ID,
]

describeDb('admin user repository against the database', () => {
  const adminUsers = createPrismaAdminUserRepository({ db })

  async function removeTestRoleChanges() {
    await db.orm.public.UserRoleChange.where((change) => change.userId.in(TEST_IDS)).deleteAll()
    await db.orm.public.UserRoleChange.where((change) => change.changedById.in(TEST_IDS)).deleteAll()
  }

  async function removeTestData() {
    await removeTestRoleChanges()
    await deleteTestUsers(TEST_IDS)
  }

  beforeAll(async () => {
    await removeTestData()
    await db.orm.public.User.createAll([
      { id: ACTOR_ID, name: 'DB Role Actor', email: 'db-role-actor@up.pt', role: 'SUPERUSER' },
      { id: TARGET_ID, name: 'DB Role Target', email: 'db-role-target@up.pt' },
      { id: OTHER_TARGET_ID, name: 'DB Role Other', email: 'db-role-other@up.pt' },
      { id: SEARCH_ALPHA_ID, name: 'Qzx Search Alpha', email: 'qzx-alpha@role-test.test' },
      { id: SEARCH_BETA_ID, name: 'Qzx Search Beta', email: 'qzx-beta@role-test.test' },
      { id: SEARCH_GAMMA_ID, name: 'Qzx Search Gamma', email: 'qzx-gamma@role-test.test' },
      { id: TIE_A_ID, name: 'Zyx Tie User', email: 'zyx-tie-a@role-test.test' },
      { id: TIE_B_ID, name: 'Zyx Tie User', email: 'zyx-tie-b@role-test.test' },
      { id: ESCAPE_UNDER_ID, name: 'Escape Under_score', email: 'escape-under@role-test.test' },
      { id: ESCAPE_UNDER_DECOY_ID, name: 'Escape UnderXscore', email: 'escape-underx@role-test.test' },
      { id: ESCAPE_BACKSLASH_ID, name: 'Escape Back\\slash', email: 'escape-backslash@role-test.test' },
      { id: ESCAPE_PLAIN_ID, name: 'Escape Backslash', email: 'escape-plain@role-test.test' },
    ])
  })

  beforeEach(async () => {
    await removeTestRoleChanges()
    await db.orm.public.User.where((user) => user.id.in(TEST_IDS)).updateAndCount({ role: 'USER' })
    await db.orm.public.User.where({ id: ACTOR_ID }).update({ role: 'SUPERUSER' })
  })

  afterAll(async () => {
    await removeTestData()
  })

  it('paginates and searches users case-insensitively by name, id and email', async () => {
    const first = await adminUsers.list({ page: 1, pageSize: 2, search: 'qzx' })
    expect(first.users.map((user) => user.name)).toEqual(['Qzx Search Alpha', 'Qzx Search Beta'])
    expect(first).toMatchObject({ page: 1, pageSize: 2, total: 3, totalPages: 2 })
    expect(first.users[0]?.createdAt).toBeInstanceOf(Date)

    const second = await adminUsers.list({ page: 2, pageSize: 2, search: 'QZX' })
    expect(second.users.map((user) => user.id)).toEqual([SEARCH_GAMMA_ID])
    expect(second).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 })

    const byNmec = await adminUsers.list({ page: 1, pageSize: 20, search: '300011' })
    expect(byNmec.users.map((user) => user.id)).toEqual([SEARCH_BETA_ID])

    const byEmail = await adminUsers.list({ page: 1, pageSize: 20, search: 'QZX-GAMMA' })
    expect(byEmail.users.map((user) => user.id)).toEqual([SEARCH_GAMMA_ID])

    const noMatch = await adminUsers.list({ page: 1, pageSize: 20, search: 'no-such-test-user' })
    expect(noMatch).toEqual({ users: [], page: 1, pageSize: 20, total: 0, totalPages: 0 })

    const wildcard = await adminUsers.list({ page: 1, pageSize: 20, search: 'qzx%' })
    expect(wildcard.total).toBe(0)

    const underscore = await adminUsers.list({ page: 1, pageSize: 20, search: 'under_score' })
    expect(underscore.users.map((user) => user.id)).toEqual([ESCAPE_UNDER_ID])

    const backslash = await adminUsers.list({ page: 1, pageSize: 20, search: 'Back\\slash' })
    expect(backslash.users.map((user) => user.id)).toEqual([ESCAPE_BACKSLASH_ID])

    const tied = await adminUsers.list({ page: 1, pageSize: 20, search: 'zyx tie' })
    expect(tied.users.map((user) => user.id)).toEqual([TIE_A_ID, TIE_B_ID])
  })

  it('updates the role and writes the audit row in the same transaction', async () => {
    const result = await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'ADMIN' })

    expect(result).toMatchObject({
      kind: 'ok',
      user: { id: TARGET_ID, name: 'DB Role Target', role: 'ADMIN' },
    })

    const updated = await db.orm.public.User.where({ id: TARGET_ID }).select('role').first()
    expect(updated?.role).toBe('ADMIN')

    const changes = await db.orm.public.UserRoleChange.where({ userId: TARGET_ID }).all()
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({
      userId: TARGET_ID,
      changedById: ACTOR_ID,
      fromRole: 'USER',
      toRole: 'ADMIN',
    })
  })

  it('rejects without writing when the actor user is missing', async () => {
    await expect(
      adminUsers.changeRole({ actorId: MISSING_ACTOR_ID, targetUserId: TARGET_ID, role: 'ADMIN' }),
    ).rejects.toThrow()

    const unchanged = await db.orm.public.User.where({ id: TARGET_ID }).select('role').first()
    expect(unchanged?.role).toBe('USER')
    const changes = await db.orm.public.UserRoleChange.where({ userId: TARGET_ID }).all()
    expect(changes).toEqual([])
  })

  it('rejects an unknown target and a same-role change without writing anything', async () => {
    expect(await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: '900300098', role: 'ADMIN' })).toEqual({
      kind: 'user-not-found',
    })
    expect(await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'USER' })).toEqual({
      kind: 'same-role',
    })

    const changes = await db.orm.public.UserRoleChange.where((change) => change.userId.in(TEST_IDS)).all()
    expect(changes).toEqual([])
  })

  it('rejects a non-superuser actor even when the target is the last superuser', async () => {
    // The actor no longer holds SUPERUSER, as after being demoted concurrently:
    // the target is the only remaining SUPERUSER.
    await db.orm.public.User.where({ id: ACTOR_ID }).update({ role: 'USER' })
    await db.orm.public.User.where({ id: TARGET_ID }).update({ role: 'SUPERUSER' })

    const result = await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'USER' })

    expect(result).toEqual({ kind: 'actor-not-superuser' })
    const unchanged = await db.orm.public.User.where({ id: TARGET_ID }).select('role').first()
    expect(unchanged?.role).toBe('SUPERUSER')
    const changes = await db.orm.public.UserRoleChange.where({ userId: TARGET_ID }).all()
    expect(changes).toEqual([])
  })

  it('serializes concurrent demotions so only one can remove a superuser', async () => {
    await db.orm.public.User.where({ id: ACTOR_ID }).update({ role: 'USER' })
    await db.orm.public.User.where((user) => user.id.in([TARGET_ID, OTHER_TARGET_ID])).updateAndCount({
      role: 'SUPERUSER',
    })

    const [first, second] = await Promise.all([
      adminUsers.changeRole({ actorId: OTHER_TARGET_ID, targetUserId: TARGET_ID, role: 'USER' }),
      adminUsers.changeRole({ actorId: TARGET_ID, targetUserId: OTHER_TARGET_ID, role: 'USER' }),
    ])

    expect([first.kind, second.kind].sort()).toEqual(['actor-not-superuser', 'ok'])

    const remaining = await db.orm.public.User.where({ role: 'SUPERUSER' })
      .where((user) => user.id.in([TARGET_ID, OTHER_TARGET_ID]))
      .select('id')
      .all()
    expect(remaining).toHaveLength(1)

    const changes = await db.orm.public.UserRoleChange.where((change) =>
      change.userId.in([TARGET_ID, OTHER_TARGET_ID]),
    ).all()
    expect(changes).toHaveLength(1)
  })

  it('records sequential role changes newest first with their actual timestamps', async () => {
    const first = await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'ADMIN' })
    const second = await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'SUPERUSER' })
    expect(first.kind).toBe('ok')
    expect(second.kind).toBe('ok')

    const page = await adminUsers.listRoleChanges(TARGET_ID, { page: 1, pageSize: 20 })
    expect(page?.changes.map((change) => [change.fromRole, change.toRole])).toEqual([
      ['ADMIN', 'SUPERUSER'],
      ['USER', 'ADMIN'],
    ])
    expect(page!.changes[0]!.createdAt.getTime()).toBeGreaterThan(page!.changes[1]!.createdAt.getTime())
  })

  it('lists role changes newest first with the actor name and both roles', async () => {
    await db.orm.public.UserRoleChange.createAll([
      {
        id: 'role-change-old',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        fromRole: 'USER',
        toRole: 'ADMIN',
        createdAt: Temporal.Instant.from('2026-01-01T00:00:00Z'),
      },
      {
        id: 'role-change-new',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        fromRole: 'ADMIN',
        toRole: 'SUPERUSER',
        createdAt: Temporal.Instant.from('2026-01-02T00:00:00Z'),
      },
      {
        id: 'role-change-other',
        userId: OTHER_TARGET_ID,
        changedById: ACTOR_ID,
        fromRole: 'USER',
        toRole: 'ADMIN',
        createdAt: Temporal.Instant.from('2026-01-03T00:00:00Z'),
      },
    ])

    const changes = await adminUsers.listRoleChanges(TARGET_ID, { page: 1, pageSize: 20 })

    expect(changes).toEqual({
      changes: [
        {
          id: 'role-change-new',
          changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
          fromRole: 'ADMIN',
          toRole: 'SUPERUSER',
          createdAt: new Date('2026-01-02T00:00:00Z'),
        },
        {
          id: 'role-change-old',
          changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
          fromRole: 'USER',
          toRole: 'ADMIN',
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
      ],
      page: 1,
      pageSize: 20,
      total: 2,
      totalPages: 1,
    })

    const second = await adminUsers.listRoleChanges(TARGET_ID, { page: 2, pageSize: 1 })
    expect(second?.changes.map((change) => change.id)).toEqual(['role-change-old'])
    expect(second).toMatchObject({ page: 2, pageSize: 1, total: 2, totalPages: 2 })

    expect(await adminUsers.listRoleChanges('900300098', { page: 1, pageSize: 20 })).toBeNull()
  })
})
