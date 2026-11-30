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
const SECOND_USER_ID = '900000002'
const SECOND_USER_EMAIL = 'db-exchange-second@up.pt'
const TEST_PERIOD_STARTS_AT = Temporal.Instant.from('2000-01-01T00:00:00Z')
const TEST_PERIOD_ENDS_AT = Temporal.Instant.from('2100-01-01T00:00:00Z')

describeDb('exchange repository against the database', () => {
  const exchanges = createExchangeRepository({ db })
  let occurrenceId = 0
  let occurrenceYear = 0
  let fromClassId = 0
  let toClassId = 0

  /**
   * Deletes every offer the test created and the cycles citing them. Cycles
   * cascade to participants, items and source links, so they must go before the
   * offers and users (both FKs are Restrict).
   */
  async function removeTestOffers() {
    const offers = await db.orm.public.ExchangeRequest.where({ creatorId: TEST_USER_ID }).select('id').all()
    if (offers.length === 0) return

    const sources = await db.orm.public.ExchangeCycleSource.where((source) =>
      source.requestId.in(offers.map((offer) => offer.id)),
    )
      .select('cycleId')
      .all()
    if (sources.length > 0) {
      await db.orm.public.ExchangeCycle.where((cycle) =>
        cycle.id.in(sources.map((source) => source.cycleId)),
      ).deleteAll()
    }

    await db.orm.public.ExchangeRequest.where({ creatorId: TEST_USER_ID }).deleteAll()
  }

  async function removeTestData() {
    await removeTestOffers()
    await db.orm.public.Enrollment.where({ userId: TEST_USER_ID }).deleteAll()
    if (occurrenceId !== 0) {
      await db.orm.public.ExchangePeriod.where({
        occurrenceId,
        occurrenceYear,
        startsAt: TEST_PERIOD_STARTS_AT,
        endsAt: TEST_PERIOD_ENDS_AT,
      }).deleteAll()
    }
    await db.orm.public.User.where((user) => user.id.in([TEST_USER_ID, SECOND_USER_ID])).deleteAll()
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

    await db.orm.public.User.createAll([
      { id: TEST_USER_ID, name: 'DB Exchange Test', email: TEST_USER_EMAIL },
      { id: SECOND_USER_ID, name: 'DB Exchange Second', email: SECOND_USER_EMAIL },
    ])
    await db.orm.public.Enrollment.create({ userId: TEST_USER_ID, classId: fromClassId })
    await db.orm.public.ExchangePeriod.create({
      occurrenceId,
      occurrenceYear,
      startsAt: TEST_PERIOD_STARTS_AT,
      endsAt: TEST_PERIOD_ENDS_AT,
    })
  })

  beforeEach(removeTestOffers)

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

  async function createTestOffer(type: 'MARKETPLACE' | 'URGENT' = 'MARKETPLACE') {
    const result = await exchanges.createOffer({
      creatorId: TEST_USER_ID,
      type,
      message: type === 'URGENT' ? 'Database materialisation test' : null,
      occurrenceId,
      occurrenceYear,
      fromClassId,
      toClassId,
      replace: false,
    })
    if (result.kind !== 'created') throw new Error(`Could not create ${type} offer: ${result.kind}`)
    return result.offer
  }

  /** Row counts for every table a materialisation touches. */
  async function exchangeTableCounts() {
    const cycles = await db.orm.public.ExchangeCycle.aggregate((aggregate) => ({ total: aggregate.count() }))
    const participants = await db.orm.public.ExchangeParticipant.aggregate((aggregate) => ({
      total: aggregate.count(),
    }))
    const items = await db.orm.public.ExchangeItem.aggregate((aggregate) => ({ total: aggregate.count() }))
    const sources = await db.orm.public.ExchangeCycleSource.aggregate((aggregate) => ({ total: aggregate.count() }))

    return {
      cycles: cycles.total,
      participants: participants.total,
      items: items.total,
      sources: sources.total,
    }
  }

  it('materialises a PENDING marketplace cycle for a claimed offer', async () => {
    const offer = await createTestOffer('MARKETPLACE')

    const outcome = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })

    expect(outcome.kind).toBe('created')
    if (outcome.kind !== 'created') return

    expect(outcome.cycle).toMatchObject({
      status: 'PENDING',
      adminState: 'UNTREATED',
      origin: 'MARKETPLACE',
    })
    expect(outcome.cycle.items).toHaveLength(2)
    expect(outcome.cycle.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: TEST_USER_ID,
          occurrenceId,
          occurrenceYear,
          fromClassId,
          toClassId,
          status: 'PENDING',
          acceptedAt: null,
        }),
        expect.objectContaining({
          userId: SECOND_USER_ID,
          occurrenceId,
          occurrenceYear,
          fromClassId: toClassId,
          toClassId: fromClassId,
          status: 'PENDING',
          acceptedAt: null,
        }),
      ]),
    )

    const participants = await db.orm.public.ExchangeParticipant.where({ cycleId: outcome.cycle.id })
      .select('userId')
      .all()
    expect(participants.map((participant) => participant.userId).sort()).toEqual([TEST_USER_ID, SECOND_USER_ID].sort())

    const sources = await db.orm.public.ExchangeCycleSource.where({ cycleId: outcome.cycle.id })
      .select('requestId')
      .all()
    expect(sources).toEqual([{ requestId: offer.id }])

    const loaded = await exchanges.findById(offer.id)
    expect(loaded).toMatchObject({
      status: 'MATCHED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: outcome.cycle.id, status: 'PENDING', origin: 'MARKETPLACE' },
    })
  })

  it('materialises an URGENT cycle for an assigned offer', async () => {
    const offer = await createTestOffer('URGENT')

    const outcome = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'URGENT',
    })

    expect(outcome.kind).toBe('created')
    if (outcome.kind !== 'created') return

    expect(outcome.cycle).toMatchObject({ status: 'PENDING', adminState: 'UNTREATED', origin: 'URGENT' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: outcome.cycle.id, origin: 'URGENT' },
    })
  })

  it('rejects a second materialisation and creates nothing', async () => {
    const offer = await createTestOffer('MARKETPLACE')
    const first = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })
    expect(first.kind).toBe('created')
    if (first.kind !== 'created') return

    const before = await exchangeTableCounts()

    const second = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })

    expect(second).toEqual({ kind: 'cycle-already-exists' })
    expect(await exchangeTableCounts()).toEqual(before)
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: first.cycle.id },
    })
  })

  it('lets only one of two concurrent materialisations create a cycle', async () => {
    const offer = await createTestOffer('MARKETPLACE')
    const before = await exchangeTableCounts()

    const [first, second] = await Promise.all([
      exchanges.materialiseCycle({
        offerId: offer.id,
        secondParticipantId: SECOND_USER_ID,
        origin: 'MARKETPLACE',
      }),
      exchanges.materialiseCycle({
        offerId: offer.id,
        secondParticipantId: SECOND_USER_ID,
        origin: 'MARKETPLACE',
      }),
    ])

    expect([first.kind, second.kind].sort()).toEqual(['created', 'cycle-already-exists'])

    const after = await exchangeTableCounts()
    expect(after).toEqual({
      cycles: before.cycles + 1,
      participants: before.participants + 2,
      items: before.items + 2,
      sources: before.sources + 1,
    })
  })

  it('rolls back the offer, cycle, participants, items and source when the write fails', async () => {
    const offer = await createTestOffer('MARKETPLACE')
    const before = await exchangeTableCounts()

    // A duplicate participant violates the (cycleId, userId) primary key after
    // the offer flip and the cycle insert have already run.
    let error: unknown
    try {
      await exchanges.materialiseCycle({
        offerId: offer.id,
        secondParticipantId: TEST_USER_ID,
        origin: 'MARKETPLACE',
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(Error)

    expect(await exchangeTableCounts()).toEqual(before)
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'OPEN',
      targetUserId: null,
      cycle: null,
    })
  })

  it('refuses an offer that is no longer open', async () => {
    const offer = await createTestOffer('MARKETPLACE')
    await db.orm.public.ExchangeRequest.where({ id: offer.id }).update({ status: 'CANCELLED' })

    const outcome = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })

    expect(outcome).toEqual({ kind: 'offer-not-open', status: 'CANCELLED' })
  })

  it('returns offer-not-found for an unknown offer', async () => {
    const outcome = await exchanges.materialiseCycle({
      offerId: '00000000-0000-4000-8000-000000000000',
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })

    expect(outcome).toEqual({ kind: 'offer-not-found' })
  })

  it('answers participant-not-found for an unknown second participant and writes nothing', async () => {
    const offer = await createTestOffer('MARKETPLACE')
    const before = await exchangeTableCounts()

    const outcome = await exchanges.materialiseCycle({
      offerId: offer.id,
      // The admin assign flow (#874) can submit a stale or mistyped id.
      secondParticipantId: '900000099',
      origin: 'MARKETPLACE',
    })

    expect(outcome).toEqual({ kind: 'participant-not-found' })
    expect(await exchangeTableCounts()).toEqual(before)
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'OPEN',
      targetUserId: null,
      cycle: null,
    })
  })
})
