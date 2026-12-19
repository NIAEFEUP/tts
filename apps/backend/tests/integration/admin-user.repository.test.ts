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
const MISSING_ACTOR_ID = '900300099'
const TEST_IDS = [ACTOR_ID, TARGET_ID, OTHER_TARGET_ID, SEARCH_ALPHA_ID, SEARCH_BETA_ID, SEARCH_GAMMA_ID]

describeDb('admin user repository against the database', () => {
  const adminUsers = createPrismaAdminUserRepository({ db })
  // A valid `.env` can seed a non-test SUPERUSER (ADMIN_ROLE=SUPERUSER). Park
  // those rows off the superuser set so the last-superuser and concurrency
  // tests have an exact count, then restore them in `afterAll`. Also restore
  // on setup failure and on SIGINT/SIGTERM so an interrupted run does not
  // leave the seeded superusers demoted.
  let baselineSuperuserIds: string[] = []
  let interrupted = false

  async function removeTestRoleChanges() {
    await db.orm.public.UserRoleChange.where((change) => change.userId.in(TEST_IDS)).deleteAll()
    await db.orm.public.UserRoleChange.where((change) => change.changedById.in(TEST_IDS)).deleteAll()
  }

  async function removeTestData() {
    await removeTestRoleChanges()
    await deleteTestUsers(TEST_IDS)
  }

  async function restoreBaselineSuperusers() {
    if (baselineSuperuserIds.length === 0) return
    const ids = baselineSuperuserIds
    baselineSuperuserIds = []
    await db.orm.public.User.where((user) => user.id.in(ids)).updateAndCount({ role: 'SUPERUSER' })
  }

  async function restoreAndExit(signal: 'SIGINT' | 'SIGTERM') {
    if (interrupted) return
    interrupted = true
    try {
      await restoreBaselineSuperusers()
    } catch (error) {
      console.error('Failed to restore baseline superusers', error)
    }
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }

  const onSigint = () => void restoreAndExit('SIGINT')
  const onSigterm = () => void restoreAndExit('SIGTERM')

  beforeAll(async () => {
    const existingSuperusers = await db.orm.public.User.where({ role: 'SUPERUSER' }).select('id').all()
    baselineSuperuserIds = existingSuperusers.map((user) => user.id).filter((id) => !TEST_IDS.includes(id))
    process.once('SIGINT', onSigint)
    process.once('SIGTERM', onSigterm)

    try {
      await removeTestData()
      if (baselineSuperuserIds.length > 0) {
        await db.orm.public.User.where((user) => user.id.in(baselineSuperuserIds)).updateAndCount({ role: 'ADMIN' })
      }
      await db.orm.public.User.createAll([
        { id: ACTOR_ID, name: 'DB Role Actor', email: 'db-role-actor@up.pt', role: 'SUPERUSER' },
        { id: TARGET_ID, name: 'DB Role Target', email: 'db-role-target@up.pt' },
        { id: OTHER_TARGET_ID, name: 'DB Role Other', email: 'db-role-other@up.pt' },
        { id: SEARCH_ALPHA_ID, name: 'Qzx Search Alpha', email: 'qzx-alpha@role-test.test' },
        { id: SEARCH_BETA_ID, name: 'Qzx Search Beta', email: 'qzx-beta@role-test.test' },
        { id: SEARCH_GAMMA_ID, name: 'Qzx Search Gamma', email: 'qzx-gamma@role-test.test' },
      ])
    } catch (error) {
      process.off('SIGINT', onSigint)
      process.off('SIGTERM', onSigterm)
      await restoreBaselineSuperusers()
      throw error
    }
  })

  beforeEach(async () => {
    await removeTestRoleChanges()
    await db.orm.public.User.where((user) => user.id.in(TEST_IDS)).updateAndCount({ role: 'USER' })
    await db.orm.public.User.where({ id: ACTOR_ID }).update({ role: 'SUPERUSER' })
  })

  afterAll(async () => {
    process.off('SIGINT', onSigint)
    process.off('SIGTERM', onSigterm)
    try {
      await removeTestData()
    } finally {
      await restoreBaselineSuperusers()
    }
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
