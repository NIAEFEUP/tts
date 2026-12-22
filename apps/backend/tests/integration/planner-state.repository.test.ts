import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import { db } from '@/infrastructure/database/prisma'
import { createPlannerStateRepository } from '@/infrastructure/database/repositories/prisma-planner-state.repository'

// Needs a PostgreSQL database with the schema applied (`bun run db:init` or
// `bun run db:sync`). Opt-in, like the other database tests: `bun run test:db`.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1'
const describeDb = RUN_DB_TESTS ? describe : describe.skip

const USER_ID = '900000020'
const OTHER_USER_ID = '900000021'

describeDb('planner state repository', () => {
  const plannerStates = createPlannerStateRepository({ db })

  const removeTestUsers = async () => {
    await db.orm.public.PlannerState.where((row) => row.userId.in([USER_ID, OTHER_USER_ID])).deleteAll()
    await db.orm.public.User.where((user) => user.id.in([USER_ID, OTHER_USER_ID])).deleteAll()
  }

  beforeEach(async () => {
    await removeTestUsers()
    await db.orm.public.User.createAll([
      { id: USER_ID, name: 'Planner State Test' },
      { id: OTHER_USER_ID, name: 'Planner State Other' },
    ])
  })

  afterAll(removeTestUsers)

  it('finds nothing before a state is saved', async () => {
    expect(await plannerStates.find(USER_ID, 2026)).toBeNull()
  })

  it('saves a state and reads it back', async () => {
    const state = JSON.stringify({ options: [{ name: 'Horário 1', courses: [[540001, 1200001]] }] })
    const saved = await plannerStates.save(USER_ID, 2026, state)

    expect(saved).toEqual({ year: 2026, state, updatedAt: expect.any(Date) })
    expect(await plannerStates.find(USER_ID, 2026)).toEqual(saved)
  })

  it('keeps a 64 KiB state intact, accents included', async () => {
    const state = 'Horário 1;'.repeat(6553).padEnd(64 * 1024, 'x')
    await plannerStates.save(USER_ID, 2026, state)

    expect((await plannerStates.find(USER_ID, 2026))?.state).toBe(state)
  })

  it('replaces the state on a second save and moves updatedAt forward', async () => {
    const first = await plannerStates.save(USER_ID, 2026, 'first')
    await Bun.sleep(5)
    const second = await plannerStates.save(USER_ID, 2026, 'second')

    expect(second.state).toBe('second')
    expect(second.updatedAt.getTime()).toBeGreaterThan(first.updatedAt.getTime())
    expect(await db.orm.public.PlannerState.where({ userId: USER_ID }).all()).toHaveLength(1)
  })

  it('keeps one state per academic year', async () => {
    await plannerStates.save(USER_ID, 2025, 'last year')
    await plannerStates.save(USER_ID, 2026, 'this year')

    expect((await plannerStates.find(USER_ID, 2025))?.state).toBe('last year')
    expect((await plannerStates.find(USER_ID, 2026))?.state).toBe('this year')
  })

  it("deletes only the student's state for that year", async () => {
    await plannerStates.save(USER_ID, 2025, 'keep')
    await plannerStates.save(USER_ID, 2026, 'remove')
    await plannerStates.save(OTHER_USER_ID, 2026, 'other student')

    await plannerStates.delete(USER_ID, 2026)

    expect(await plannerStates.find(USER_ID, 2026)).toBeNull()
    expect((await plannerStates.find(USER_ID, 2025))?.state).toBe('keep')
    expect((await plannerStates.find(OTHER_USER_ID, 2026))?.state).toBe('other student')
  })

  it('deletes a missing state without failing', async () => {
    await plannerStates.delete(USER_ID, 2030)

    expect(await plannerStates.find(USER_ID, 2030)).toBeNull()
  })
})
