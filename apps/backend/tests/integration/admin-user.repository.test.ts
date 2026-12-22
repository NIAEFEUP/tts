import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import { createGetUserScopes } from '@/application/use-cases/admin/get-user-scopes'
import { db } from '@/infrastructure/database/prisma'
import { createAdminRepository } from '@/infrastructure/database/repositories/prisma-admin.repository'
import { createPrismaAdminUserRepository } from '@/infrastructure/database/repositories/prisma-admin-user.repository'

import { expectRejects } from '../support/promise-assertions'
import { deleteTestUsers, describeDb, listOccurrenceDetails } from './support/db-test-utils'

// Exercises the Prisma admin-user repository against real PostgreSQL: search
// and pagination semantics, the transactional role update + audit insert, the
// last-superuser guard under concurrent demotions, audit ordering, and the
// course/occurrence scope grants/revocations. Needs a seeded database; run with
// `bun run test:db`.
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
  const getUserScopes = createGetUserScopes({
    users: adminUsers,
    admins: createAdminRepository({ db }),
  })
  let seedCourseId = 0
  let seedCourse = { id: 0, acronym: '', name: '' }
  let seedOccurrence = { id: 0, year: 0 }
  let seedOccurrenceLabel = { id: 0, year: 0, acronym: '', name: '' }

  async function removeTestRoleChanges() {
    await db.orm.public.UserAdminChange.where((change) => change.userId.in(TEST_IDS)).deleteAll()
    await db.orm.public.UserAdminChange.where((change) => change.changedById.in(TEST_IDS)).deleteAll()
  }

  async function removeTestScopes() {
    await db.orm.public.AdminCourse.where((scope) => scope.userId.in(TEST_IDS)).deleteAll()
    await db.orm.public.AdminOccurrence.where((scope) => scope.userId.in(TEST_IDS)).deleteAll()
  }

  async function removeTestData() {
    await removeTestRoleChanges()
    await removeTestScopes()
    await deleteTestUsers(TEST_IDS)
  }

  beforeAll(async () => {
    const [occurrence] = await listOccurrenceDetails()
    if (!occurrence) throw new Error('Run `bun run db:seed:demo` before the database tests')
    seedCourseId = occurrence.courseId
    seedOccurrence = { id: occurrence.id, year: occurrence.year }
    const course = await db.orm.public.Course.where({ id: seedCourseId }).select('id', 'acronym', 'name').first()
    if (!course) throw new Error(`Seeded course ${seedCourseId} not found`)
    seedCourse = course

    const unit = await db.orm.public.CourseUnit.where({ id: occurrence.courseUnitId }).select('acronym', 'name').first()
    if (!unit) throw new Error(`Seeded course unit ${occurrence.courseUnitId} not found`)
    seedOccurrenceLabel = {
      id: seedOccurrence.id,
      year: seedOccurrence.year,
      acronym: unit.acronym,
      name: unit.name,
    }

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
    await removeTestScopes()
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

  it('filters by one or more roles', async () => {
    const admins = await adminUsers.list({
      page: 1,
      pageSize: 20,
      search: 'DB Role',
      roles: ['SUPERUSER', 'ADMIN'],
    })
    expect(admins.users.map((user) => user.id)).toEqual([ACTOR_ID])
    expect(admins.total).toBe(1)

    const users = await adminUsers.list({ page: 1, pageSize: 20, search: 'DB Role', roles: ['USER'] })
    expect(users.users.map((user) => user.id)).toEqual([OTHER_TARGET_ID, TARGET_ID])
    expect(users.total).toBe(2)
  })

  it('updates the role and writes the audit row in the same transaction', async () => {
    const result = await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'ADMIN' })

    expect(result).toMatchObject({
      kind: 'ok',
      user: { id: TARGET_ID, name: 'DB Role Target', role: 'ADMIN' },
    })

    const updated = await db.orm.public.User.where({ id: TARGET_ID }).select('role').first()
    expect(updated?.role).toBe('ADMIN')

    const changes = await db.orm.public.UserAdminChange.where({ userId: TARGET_ID }).all()
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({
      userId: TARGET_ID,
      changedById: ACTOR_ID,
      kind: 'ROLE',
      fromRole: 'USER',
      toRole: 'ADMIN',
    })
  })

  it('rejects without writing when the actor user is missing', async () => {
    await expectRejects(
      adminUsers.changeRole({ actorId: MISSING_ACTOR_ID, targetUserId: TARGET_ID, role: 'ADMIN' }),
      `User ${MISSING_ACTOR_ID} not found`,
    )

    const unchanged = await db.orm.public.User.where({ id: TARGET_ID }).select('role').first()
    expect(unchanged?.role).toBe('USER')
    const changes = await db.orm.public.UserAdminChange.where({ userId: TARGET_ID }).all()
    expect(changes).toEqual([])
  })

  it('rejects an unknown target and a same-role change without writing anything', async () => {
    expect(await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: '900300098', role: 'ADMIN' })).toEqual({
      kind: 'user-not-found',
    })
    expect(await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'USER' })).toEqual({
      kind: 'same-role',
    })

    const changes = await db.orm.public.UserAdminChange.where((change) => change.userId.in(TEST_IDS)).all()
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
    const changes = await db.orm.public.UserAdminChange.where({ userId: TARGET_ID }).all()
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

    const changes = await db.orm.public.UserAdminChange.where((change) =>
      change.userId.in([TARGET_ID, OTHER_TARGET_ID]),
    ).all()
    expect(changes).toHaveLength(1)
  })

  it('records sequential role changes newest first with their actual timestamps', async () => {
    const first = await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'ADMIN' })
    const second = await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'SUPERUSER' })
    expect(first.kind).toBe('ok')
    expect(second.kind).toBe('ok')

    const page = await adminUsers.listChanges(TARGET_ID, { page: 1, pageSize: 20 })
    expect(page?.changes.map((change) => (change.kind === 'ROLE' ? [change.fromRole, change.toRole] : []))).toEqual([
      ['ADMIN', 'SUPERUSER'],
      ['USER', 'ADMIN'],
    ])
    expect(page!.changes[0]!.createdAt.getTime()).toBeGreaterThan(page!.changes[1]!.createdAt.getTime())
  })

  it('lists role changes newest first with the actor name and both roles', async () => {
    await db.orm.public.UserAdminChange.createAll([
      {
        id: 'role-change-old',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'ROLE',
        fromRole: 'USER',
        toRole: 'ADMIN',
        createdAt: Temporal.Instant.from('2026-01-01T00:00:00Z'),
      },
      {
        id: 'role-change-new',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'ROLE',
        fromRole: 'ADMIN',
        toRole: 'SUPERUSER',
        createdAt: Temporal.Instant.from('2026-01-02T00:00:00Z'),
      },
      {
        id: 'role-change-other',
        userId: OTHER_TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'ROLE',
        fromRole: 'USER',
        toRole: 'ADMIN',
        createdAt: Temporal.Instant.from('2026-01-03T00:00:00Z'),
      },
    ])

    const changes = await adminUsers.listChanges(TARGET_ID, { page: 1, pageSize: 20 })

    expect(changes).toEqual({
      changes: [
        {
          id: 'role-change-new',
          changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
          kind: 'ROLE',
          fromRole: 'ADMIN',
          toRole: 'SUPERUSER',
          createdAt: new Date('2026-01-02T00:00:00Z'),
        },
        {
          id: 'role-change-old',
          changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
          kind: 'ROLE',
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

    const second = await adminUsers.listChanges(TARGET_ID, { page: 2, pageSize: 1 })
    expect(second?.changes.map((change) => change.id)).toEqual(['role-change-old'])
    expect(second).toMatchObject({ page: 2, pageSize: 1, total: 2, totalPages: 2 })

    expect(await adminUsers.listChanges('900300098', { page: 1, pageSize: 20 })).toBeNull()
  })

  it('grants and revokes a course scope idempotently with audit rows', async () => {
    await db.orm.public.User.where({ id: TARGET_ID }).update({ role: 'ADMIN' })

    expect(
      await adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ).toEqual({ kind: 'ok' })
    expect(
      await adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ).toEqual({ kind: 'ok' })

    const scopeRows = await db.orm.public.AdminCourse.where({ userId: TARGET_ID }).all()
    expect(scopeRows).toEqual([{ userId: TARGET_ID, courseId: seedCourseId }])
    const changes = await adminUsers.listChanges(TARGET_ID, { page: 1, pageSize: 20 })
    expect(changes?.changes).toEqual([
      expect.objectContaining({
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'COURSE_SCOPE',
        action: 'GRANT',
        courseId: seedCourseId,
      }),
    ])

    const scopes = await getUserScopes(TARGET_ID)
    expect(scopes?.courses.map((course) => course.id)).toContain(seedCourseId)
    const afterGrant = await adminUsers.list({ page: 1, pageSize: 20, search: 'DB Role Target' })
    expect(afterGrant.users[0]?.scopeCounts).toEqual({ courses: 1, occurrences: 0 })

    expect(
      await adminUsers.revokeCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ).toEqual({ kind: 'ok' })
    expect(
      await adminUsers.revokeCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ).toEqual({ kind: 'ok' })

    expect(await db.orm.public.AdminCourse.where({ userId: TARGET_ID }).all()).toEqual([])
    const afterRevoke = await adminUsers.list({ page: 1, pageSize: 20, search: 'DB Role Target' })
    expect(afterRevoke.users[0]?.scopeCounts).toEqual({ courses: 0, occurrences: 0 })
    const afterRevokeChanges = await adminUsers.listChanges(TARGET_ID, { page: 1, pageSize: 20 })
    expect(afterRevokeChanges?.changes.map((change) => change.kind === 'COURSE_SCOPE' && change.action)).toEqual([
      'REVOKE',
      'GRANT',
    ])
  })

  it('grants and revokes an occurrence scope idempotently with audit rows', async () => {
    await db.orm.public.User.where({ id: TARGET_ID }).update({ role: 'ADMIN' })

    expect(
      await adminUsers.grantOccurrenceScope({
        actorId: ACTOR_ID,
        targetUserId: TARGET_ID,
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
      }),
    ).toEqual({ kind: 'ok' })
    expect(
      await adminUsers.grantOccurrenceScope({
        actorId: ACTOR_ID,
        targetUserId: TARGET_ID,
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
      }),
    ).toEqual({ kind: 'ok' })

    const scopeRows = await db.orm.public.AdminOccurrence.where({ userId: TARGET_ID }).all()
    expect(scopeRows).toEqual([
      { userId: TARGET_ID, occurrenceId: seedOccurrence.id, occurrenceYear: seedOccurrence.year },
    ])
    const changes = await adminUsers.listChanges(TARGET_ID, { page: 1, pageSize: 20 })
    expect(changes?.changes).toEqual([
      expect.objectContaining({
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
      }),
    ])

    const scopes = await getUserScopes(TARGET_ID)
    expect(scopes?.occurrences.map((occurrence) => `${occurrence.id}:${occurrence.year}`)).toContain(
      `${seedOccurrence.id}:${seedOccurrence.year}`,
    )
    const afterGrant = await adminUsers.list({ page: 1, pageSize: 20, search: 'DB Role Target' })
    expect(afterGrant.users[0]?.scopeCounts).toEqual({ courses: 0, occurrences: 1 })

    expect(
      await adminUsers.revokeOccurrenceScope({
        actorId: ACTOR_ID,
        targetUserId: TARGET_ID,
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
      }),
    ).toEqual({ kind: 'ok' })
    expect(
      await adminUsers.revokeOccurrenceScope({
        actorId: ACTOR_ID,
        targetUserId: TARGET_ID,
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
      }),
    ).toEqual({ kind: 'ok' })

    expect(await db.orm.public.AdminOccurrence.where({ userId: TARGET_ID }).all()).toEqual([])
    const afterRevokeScopeCounts = await adminUsers.list({ page: 1, pageSize: 20, search: 'DB Role Target' })
    expect(afterRevokeScopeCounts.users[0]?.scopeCounts).toEqual({ courses: 0, occurrences: 0 })
    const afterRevoke = await adminUsers.listChanges(TARGET_ID, { page: 1, pageSize: 20 })
    expect(afterRevoke?.changes.map((change) => change.kind === 'OCCURRENCE_SCOPE' && change.action)).toEqual([
      'REVOKE',
      'GRANT',
    ])
  })

  it('rejects invalid scope mutations without writing rows', async () => {
    // USER cannot be granted a scope.
    expect(
      await adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ).toEqual({ kind: 'user-not-admin' })
    expect(
      await adminUsers.grantOccurrenceScope({
        actorId: ACTOR_ID,
        targetUserId: TARGET_ID,
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
      }),
    ).toEqual({ kind: 'user-not-admin' })

    // Unknown target, course and occurrence.
    expect(
      await adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: '900300098', courseId: seedCourseId }),
    ).toEqual({ kind: 'user-not-found' })
    await db.orm.public.User.where({ id: TARGET_ID }).update({ role: 'ADMIN' })
    expect(
      await adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: 999999999 }),
    ).toEqual({ kind: 'course-not-found' })
    expect(
      await adminUsers.grantOccurrenceScope({
        actorId: ACTOR_ID,
        targetUserId: TARGET_ID,
        occurrenceId: 999999999,
        occurrenceYear: 2025,
      }),
    ).toEqual({ kind: 'occurrence-not-found' })

    // Non-superuser actor.
    await db.orm.public.User.where({ id: ACTOR_ID }).update({ role: 'ADMIN' })
    expect(
      await adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ).toEqual({ kind: 'actor-not-superuser' })

    expect(await db.orm.public.AdminCourse.where((scope) => scope.userId.in(TEST_IDS)).all()).toEqual([])
    expect(await db.orm.public.AdminOccurrence.where((scope) => scope.userId.in(TEST_IDS)).all()).toEqual([])
    expect(await db.orm.public.UserAdminChange.where((change) => change.userId.in(TEST_IDS)).all()).toEqual([])
  })

  it('allows revoking a leftover scope from a demoted USER', async () => {
    await db.orm.public.AdminCourse.create({ userId: TARGET_ID, courseId: seedCourseId })

    expect(
      await adminUsers.revokeCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ).toEqual({ kind: 'ok' })

    expect(await db.orm.public.AdminCourse.where({ userId: TARGET_ID }).all()).toEqual([])
    const changes = await adminUsers.listChanges(TARGET_ID, { page: 1, pageSize: 20 })
    expect(changes?.changes).toEqual([
      expect.objectContaining({ kind: 'COURSE_SCOPE', action: 'REVOKE', courseId: seedCourseId }),
    ])
  })

  it('serializes concurrent scope grants into one row and one audit row', async () => {
    await db.orm.public.User.where({ id: TARGET_ID }).update({ role: 'ADMIN' })

    const results = await Promise.all([
      adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
      adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ])

    expect(results).toEqual([{ kind: 'ok' }, { kind: 'ok' }])
    expect(await db.orm.public.AdminCourse.where({ userId: TARGET_ID }).all()).toHaveLength(1)
    expect(await db.orm.public.UserAdminChange.where({ userId: TARGET_ID }).all()).toHaveLength(1)
  })

  it('lists global changes newest first with target user, actor names and id tie-breaker', async () => {
    // Far-future timestamps keep these rows at the top of the shared table even
    // when other integration suites leave audit rows behind.
    await db.orm.public.UserAdminChange.createAll([
      {
        id: 'global-old-role',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'ROLE',
        fromRole: 'USER',
        toRole: 'ADMIN',
        createdAt: Temporal.Instant.from('2099-01-01T00:00:00Z'),
      },
      {
        id: 'global-tie-a',
        userId: OTHER_TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'COURSE_SCOPE',
        action: 'GRANT',
        courseId: seedCourseId,
        createdAt: Temporal.Instant.from('2099-01-02T00:00:00Z'),
      },
      {
        id: 'global-tie-b',
        userId: TARGET_ID,
        changedById: OTHER_TARGET_ID,
        kind: 'OCCURRENCE_SCOPE',
        action: 'REVOKE',
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
        createdAt: Temporal.Instant.from('2099-01-02T00:00:00Z'),
      },
      {
        id: 'global-new-role',
        userId: OTHER_TARGET_ID,
        changedById: OTHER_TARGET_ID,
        kind: 'ROLE',
        fromRole: 'ADMIN',
        toRole: 'USER',
        createdAt: Temporal.Instant.from('2099-01-03T00:00:00Z'),
      },
    ])

    const page = await adminUsers.listAllChanges({ page: 1, pageSize: 20 })

    expect(page.changes.slice(0, 4)).toEqual([
      {
        id: 'global-new-role',
        user: { id: OTHER_TARGET_ID, name: 'DB Role Other' },
        changedBy: { id: OTHER_TARGET_ID, name: 'DB Role Other' },
        kind: 'ROLE',
        fromRole: 'ADMIN',
        toRole: 'USER',
        createdAt: new Date('2099-01-03T00:00:00Z'),
      },
      {
        id: 'global-tie-b',
        user: { id: TARGET_ID, name: 'DB Role Target' },
        changedBy: { id: OTHER_TARGET_ID, name: 'DB Role Other' },
        kind: 'OCCURRENCE_SCOPE',
        action: 'REVOKE',
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
        occurrence: seedOccurrenceLabel,
        createdAt: new Date('2099-01-02T00:00:00Z'),
      },
      {
        id: 'global-tie-a',
        user: { id: OTHER_TARGET_ID, name: 'DB Role Other' },
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'COURSE_SCOPE',
        action: 'GRANT',
        courseId: seedCourseId,
        course: { id: seedCourse.id, acronym: seedCourse.acronym, name: seedCourse.name },
        createdAt: new Date('2099-01-02T00:00:00Z'),
      },
      {
        id: 'global-old-role',
        user: { id: TARGET_ID, name: 'DB Role Target' },
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'ROLE',
        fromRole: 'USER',
        toRole: 'ADMIN',
        createdAt: new Date('2099-01-01T00:00:00Z'),
      },
    ])
    expect(page.page).toBe(1)
    expect(page.pageSize).toBe(20)
    expect(page.total).toBeGreaterThanOrEqual(4)
    expect(page.totalPages).toBe(Math.ceil(page.total / 20))

    const firstPage = await adminUsers.listAllChanges({ page: 1, pageSize: 1, userId: TARGET_ID })
    expect(firstPage.changes.map((change) => change.id)).toEqual(['global-tie-b'])
    expect(firstPage).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 })

    const secondPage = await adminUsers.listAllChanges({ page: 2, pageSize: 1, userId: TARGET_ID })
    expect(secondPage.changes.map((change) => change.id)).toEqual(['global-old-role'])
    expect(secondPage).toMatchObject({ page: 2, pageSize: 1, total: 2, totalPages: 2 })
  })

  it('resolves course labels for global course changes and null for missing courses', async () => {
    await db.orm.public.UserAdminChange.createAll([
      {
        id: 'global-course-known',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'COURSE_SCOPE',
        action: 'GRANT',
        courseId: seedCourseId,
        createdAt: Temporal.Instant.from('2099-03-01T00:00:00Z'),
      },
      {
        id: 'global-course-missing',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'COURSE_SCOPE',
        action: 'REVOKE',
        courseId: 999999999,
        createdAt: Temporal.Instant.from('2099-03-02T00:00:00Z'),
      },
    ])

    const page = await adminUsers.listAllChanges({
      page: 1,
      pageSize: 20,
      userId: TARGET_ID,
      kind: ['COURSE_SCOPE'],
    })

    expect(page.changes).toEqual([
      {
        id: 'global-course-missing',
        user: { id: TARGET_ID, name: 'DB Role Target' },
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'COURSE_SCOPE',
        action: 'REVOKE',
        courseId: 999999999,
        course: null,
        createdAt: new Date('2099-03-02T00:00:00Z'),
      },
      {
        id: 'global-course-known',
        user: { id: TARGET_ID, name: 'DB Role Target' },
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'COURSE_SCOPE',
        action: 'GRANT',
        courseId: seedCourseId,
        course: { id: seedCourse.id, acronym: seedCourse.acronym, name: seedCourse.name },
        createdAt: new Date('2099-03-01T00:00:00Z'),
      },
    ])
  })

  it('resolves occurrence labels by composite key and null for missing pairs', async () => {
    const wrongYear = seedOccurrence.year + 50
    await db.orm.public.UserAdminChange.createAll([
      {
        id: 'global-occurrence-known',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
        createdAt: Temporal.Instant.from('2099-04-01T00:00:00Z'),
      },
      {
        id: 'global-occurrence-wrong-year',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'OCCURRENCE_SCOPE',
        action: 'REVOKE',
        occurrenceId: seedOccurrence.id,
        occurrenceYear: wrongYear,
        createdAt: Temporal.Instant.from('2099-04-02T00:00:00Z'),
      },
      {
        id: 'global-occurrence-missing',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: 999999999,
        occurrenceYear: seedOccurrence.year,
        createdAt: Temporal.Instant.from('2099-04-03T00:00:00Z'),
      },
    ])

    const page = await adminUsers.listAllChanges({
      page: 1,
      pageSize: 20,
      userId: TARGET_ID,
      kind: ['OCCURRENCE_SCOPE'],
    })

    expect(page.changes).toEqual([
      {
        id: 'global-occurrence-missing',
        user: { id: TARGET_ID, name: 'DB Role Target' },
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: 999999999,
        occurrenceYear: seedOccurrence.year,
        occurrence: null,
        createdAt: new Date('2099-04-03T00:00:00Z'),
      },
      {
        id: 'global-occurrence-wrong-year',
        user: { id: TARGET_ID, name: 'DB Role Target' },
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'OCCURRENCE_SCOPE',
        action: 'REVOKE',
        occurrenceId: seedOccurrence.id,
        occurrenceYear: wrongYear,
        occurrence: null,
        createdAt: new Date('2099-04-02T00:00:00Z'),
      },
      {
        id: 'global-occurrence-known',
        user: { id: TARGET_ID, name: 'DB Role Target' },
        changedBy: { id: ACTOR_ID, name: 'DB Role Actor' },
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
        occurrence: seedOccurrenceLabel,
        createdAt: new Date('2099-04-01T00:00:00Z'),
      },
    ])
  })

  it('filters global changes by user, actor, kind and action individually and combined', async () => {
    await db.orm.public.UserAdminChange.createAll([
      {
        id: 'filter-role-old',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'ROLE',
        fromRole: 'USER',
        toRole: 'ADMIN',
        createdAt: Temporal.Instant.from('2099-02-01T00:00:00Z'),
      },
      {
        id: 'filter-course-grant',
        userId: TARGET_ID,
        changedById: OTHER_TARGET_ID,
        kind: 'COURSE_SCOPE',
        action: 'GRANT',
        courseId: seedCourseId,
        createdAt: Temporal.Instant.from('2099-02-02T00:00:00Z'),
      },
      {
        id: 'filter-course-revoke',
        userId: OTHER_TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'COURSE_SCOPE',
        action: 'REVOKE',
        courseId: seedCourseId,
        createdAt: Temporal.Instant.from('2099-02-03T00:00:00Z'),
      },
      {
        id: 'filter-occurrence-grant',
        userId: TARGET_ID,
        changedById: ACTOR_ID,
        kind: 'OCCURRENCE_SCOPE',
        action: 'GRANT',
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
        createdAt: Temporal.Instant.from('2099-02-04T00:00:00Z'),
      },
      {
        id: 'filter-role-new',
        userId: OTHER_TARGET_ID,
        changedById: OTHER_TARGET_ID,
        kind: 'ROLE',
        fromRole: 'ADMIN',
        toRole: 'USER',
        createdAt: Temporal.Instant.from('2099-02-05T00:00:00Z'),
      },
    ])

    const ourIds = async (filters: Parameters<typeof adminUsers.listAllChanges>[0]) =>
      (await adminUsers.listAllChanges(filters)).changes
        .filter((change) => change.id.startsWith('filter-'))
        .map((change) => change.id)

    const byUser = await adminUsers.listAllChanges({ page: 1, pageSize: 20, userId: TARGET_ID })
    expect(byUser.changes.map((change) => change.id)).toEqual([
      'filter-occurrence-grant',
      'filter-course-grant',
      'filter-role-old',
    ])
    expect(byUser).toMatchObject({ total: 3, totalPages: 1 })

    const byActor = await adminUsers.listAllChanges({ page: 1, pageSize: 20, changedById: ACTOR_ID })
    expect(byActor.changes.map((change) => change.id)).toEqual([
      'filter-occurrence-grant',
      'filter-course-revoke',
      'filter-role-old',
    ])
    expect(byActor).toMatchObject({ total: 3, totalPages: 1 })

    expect(await ourIds({ page: 1, pageSize: 20, kind: ['ROLE'] })).toEqual(['filter-role-new', 'filter-role-old'])
    expect(await ourIds({ page: 1, pageSize: 20, kind: ['COURSE_SCOPE', 'OCCURRENCE_SCOPE'] })).toEqual([
      'filter-occurrence-grant',
      'filter-course-revoke',
      'filter-course-grant',
    ])

    expect(await ourIds({ page: 1, pageSize: 20, action: 'GRANT' })).toEqual([
      'filter-occurrence-grant',
      'filter-course-grant',
    ])
    expect(await ourIds({ page: 1, pageSize: 20, action: 'REVOKE' })).toEqual(['filter-course-revoke'])
    expect(await adminUsers.listAllChanges({ page: 1, pageSize: 20, kind: ['ROLE'], action: 'GRANT' })).toEqual({
      changes: [],
      page: 1,
      pageSize: 20,
      total: 0,
      totalPages: 0,
    })

    const combined = await adminUsers.listAllChanges({
      page: 1,
      pageSize: 20,
      userId: TARGET_ID,
      changedById: ACTOR_ID,
      kind: ['COURSE_SCOPE', 'OCCURRENCE_SCOPE'],
      action: 'GRANT',
    })
    expect(combined.changes.map((change) => change.id)).toEqual(['filter-occurrence-grant'])
    expect(combined).toMatchObject({ total: 1, totalPages: 1 })

    const firstPage = await adminUsers.listAllChanges({ page: 1, pageSize: 2, userId: TARGET_ID })
    expect(firstPage.changes.map((change) => change.id)).toEqual(['filter-occurrence-grant', 'filter-course-grant'])
    expect(firstPage).toMatchObject({ page: 1, pageSize: 2, total: 3, totalPages: 2 })

    const secondPage = await adminUsers.listAllChanges({ page: 2, pageSize: 2, userId: TARGET_ID })
    expect(secondPage.changes.map((change) => change.id)).toEqual(['filter-role-old'])
    expect(secondPage).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 })

    const missing = await adminUsers.listAllChanges({ page: 1, pageSize: 20, userId: '900300098' })
    expect(missing).toEqual({ changes: [], page: 1, pageSize: 20, total: 0, totalPages: 0 })
    const missingActor = await adminUsers.listAllChanges({ page: 1, pageSize: 20, changedById: '900300098' })
    expect(missingActor).toEqual({ changes: [], page: 1, pageSize: 20, total: 0, totalPages: 0 })
  })

  it('reads rows written by role and scope mutations through the global query', async () => {
    expect(await adminUsers.changeRole({ actorId: ACTOR_ID, targetUserId: TARGET_ID, role: 'ADMIN' })).toMatchObject({
      kind: 'ok',
    })
    expect(
      await adminUsers.grantCourseScope({ actorId: ACTOR_ID, targetUserId: TARGET_ID, courseId: seedCourseId }),
    ).toEqual({ kind: 'ok' })
    expect(
      await adminUsers.grantOccurrenceScope({
        actorId: ACTOR_ID,
        targetUserId: TARGET_ID,
        occurrenceId: seedOccurrence.id,
        occurrenceYear: seedOccurrence.year,
      }),
    ).toEqual({ kind: 'ok' })

    const page = await adminUsers.listAllChanges({ page: 1, pageSize: 20, userId: TARGET_ID })

    expect(page.total).toBe(3)
    expect(page.totalPages).toBe(1)
    expect(page.changes.map((change) => change.kind)).toEqual(['OCCURRENCE_SCOPE', 'COURSE_SCOPE', 'ROLE'])
    for (const change of page.changes) {
      expect(change.user).toEqual({ id: TARGET_ID, name: 'DB Role Target' })
      expect(change.changedBy).toEqual({ id: ACTOR_ID, name: 'DB Role Actor' })
    }

    const grants = await adminUsers.listAllChanges({ page: 1, pageSize: 20, userId: TARGET_ID, action: 'GRANT' })
    expect(grants.changes.map((change) => change.kind)).toEqual(['OCCURRENCE_SCOPE', 'COURSE_SCOPE'])
  })
})
