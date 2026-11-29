import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import { createExchangeRepository } from '@/infrastructure/database/repositories/prisma-exchange.repository'
import { db } from '@/infrastructure/database/prisma'

// These tests need a seeded PostgreSQL database (`bun run db:seed:demo`) and
// are opt-in, so the default `bun run test` stays database-free. Run them with
// `bun run test:db` (or `RUN_DB_TESTS=1 bun run test tests/integration`).
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1'
const describeDb = RUN_DB_TESTS ? describe : describe.skip

const TEST_USER_ID = '900000001'
const TEST_USER_EMAIL = 'db-exchange-test@up.pt'
const TEST_PERIOD_STARTS_AT = Temporal.Instant.from('2000-01-01T00:00:00Z')
const TEST_PERIOD_ENDS_AT = Temporal.Instant.from('2100-01-01T00:00:00Z')

describeDb('exchange repository against the database', () => {
  const exchanges = createExchangeRepository({ db })
  let occurrenceId = 0
  let occurrenceYear = 0
  let fromClassId = 0
  let toClassId = 0

  async function removeTestData() {
    await db.orm.public.ExchangeRequest.where({ creatorId: TEST_USER_ID }).delete()
    await db.orm.public.Enrollment.where({ userId: TEST_USER_ID }).delete()
    if (occurrenceId !== 0) {
      await db.orm.public.ExchangePeriod.where({
        occurrenceId,
        occurrenceYear,
        startsAt: TEST_PERIOD_STARTS_AT,
        endsAt: TEST_PERIOD_ENDS_AT,
      }).delete()
    }
    await db.orm.public.User.where({ id: TEST_USER_ID }).delete()
  }

  beforeAll(async () => {
    // Two classes of the same occurrence, from the demo seeder.
    const classes = await db.orm.public.Class.select('id', 'occurrenceId', 'occurrenceYear')
      .orderBy((classRow) => classRow.id.asc())
      .all()

    const byOccurrence = new Map<string, { id: number; occurrenceId: number; occurrenceYear: number }[]>()
    for (const classRow of classes) {
      const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
      const list = byOccurrence.get(key) ?? []
      list.push(classRow)
      byOccurrence.set(key, list)
    }

    const pair = [...byOccurrence.values()].find((list) => list.length >= 2)
    if (!pair) throw new Error('Run `bun run db:seed:demo` before the database tests')

    const [fromClass, toClass] = pair
    fromClassId = fromClass.id
    occurrenceId = fromClass.occurrenceId
    occurrenceYear = fromClass.occurrenceYear
    toClassId = toClass.id

    // Remove leftovers from an interrupted previous run before the insert.
    await removeTestData()

    await db.orm.public.User.create({
      id: TEST_USER_ID,
      name: 'DB Exchange Test',
      email: TEST_USER_EMAIL,
    })
    await db.orm.public.Enrollment.create({ userId: TEST_USER_ID, classId: fromClassId })
    await db.orm.public.ExchangePeriod.create({
      occurrenceId,
      occurrenceYear,
      startsAt: TEST_PERIOD_STARTS_AT,
      endsAt: TEST_PERIOD_ENDS_AT,
    })
  })

  beforeEach(async () => {
    await db.orm.public.ExchangeRequest.where({ creatorId: TEST_USER_ID }).delete()
  })

  afterAll(removeTestData)

  it('creates a marketplace offer and reads it back', async () => {
    const result = await exchanges.createOffer({
      creatorId: TEST_USER_ID,
      type: 'MARKETPLACE',
      message: null,
      occurrenceId,
      occurrenceYear,
      fromClassId,
      toClassId,
      replace: false,
    })

    expect(result.kind).toBe('created')
    if (result.kind !== 'created') return

    expect(result.offer).toMatchObject({
      creatorId: TEST_USER_ID,
      type: 'MARKETPLACE',
      status: 'OPEN',
      message: null,
      occurrenceId,
      occurrenceYear,
      fromClassId,
      toClassId,
      cycle: null,
    })

    const loaded = await exchanges.findById(result.offer.id)
    expect(loaded).toMatchObject({
      id: result.offer.id,
      creatorId: TEST_USER_ID,
      status: 'OPEN',
      cycle: null,
    })
  })

  it('rejects a duplicate and cancels the old offer when replace is set', async () => {
    const first = await exchanges.createOffer({
      creatorId: TEST_USER_ID,
      type: 'MARKETPLACE',
      message: null,
      occurrenceId,
      occurrenceYear,
      fromClassId,
      toClassId,
      replace: false,
    })
    expect(first.kind).toBe('created')
    if (first.kind !== 'created') return

    const duplicate = await exchanges.createOffer({
      creatorId: TEST_USER_ID,
      type: 'MARKETPLACE',
      message: null,
      occurrenceId,
      occurrenceYear,
      fromClassId,
      toClassId,
      replace: false,
    })
    expect(duplicate).toEqual({ kind: 'duplicate' })

    const replaced = await exchanges.createOffer({
      creatorId: TEST_USER_ID,
      type: 'URGENT',
      message: 'Database integration test',
      occurrenceId,
      occurrenceYear,
      fromClassId,
      toClassId,
      replace: true,
    })
    expect(replaced.kind).toBe('created')
    if (replaced.kind !== 'created') return

    expect(replaced.offer).toMatchObject({ type: 'URGENT', message: 'Database integration test', status: 'OPEN' })
    expect(await exchanges.findById(first.offer.id)).toMatchObject({ status: 'CANCELLED' })
    expect(await exchanges.findById(replaced.offer.id)).toMatchObject({ status: 'OPEN' })
  })

  it('returns invalid-class when a class does not belong to the occurrence', async () => {
    const result = await exchanges.createOffer({
      creatorId: TEST_USER_ID,
      type: 'MARKETPLACE',
      message: null,
      occurrenceId,
      occurrenceYear,
      fromClassId,
      // Outside the occurrence, and not an existing class id.
      toClassId: 2147483647,
      replace: false,
    })

    expect(result).toEqual({ kind: 'invalid-class' })
  })

  it('returns null for an unknown offer id', async () => {
    expect(await exchanges.findById('00000000-0000-4000-8000-000000000000')).toBeNull()
  })
})
