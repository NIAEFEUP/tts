import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import { createExchangeVerificationToken, createVerifyExchange } from '@/application/use-cases/exchange/verify-exchange'
import { createExchangeRepository } from '@/infrastructure/database/repositories/prisma-exchange.repository'
import { db } from '@/infrastructure/database/prisma'
import { describeDb, holdTransactionLock, raceWithoutDeadlock, waitForLockWaiters } from './support/db-test-utils'

type TransactionClient = Parameters<Parameters<typeof db.transaction>[0]>[0]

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

  it('scopes related offers to open, visible moves of the same occurrence and excludes the reference', async () => {
    const move = { occurrenceId, occurrenceYear, fromClassId, toClassId }
    const reference = await db.orm.public.ExchangeRequest.create({
      ...move,
      creatorId: TEST_USER_ID,
      type: 'MARKETPLACE',
    })
    const reverse = await db.orm.public.ExchangeRequest.create({
      ...move,
      creatorId: TEST_USER_ID,
      type: 'MARKETPLACE',
      fromClassId: toClassId,
      toClassId: fromClassId,
    })
    const privateOffer = await db.orm.public.ExchangeRequest.create({
      ...move,
      creatorId: TEST_USER_ID,
      type: 'URGENT',
      message: 'Private justification',
    })
    const closed = await db.orm.public.ExchangeRequest.create({
      ...move,
      creatorId: TEST_USER_ID,
      type: 'MARKETPLACE',
      status: 'CANCELLED',
    })
    const related = (viewerId: string, isAdmin: boolean) =>
      exchanges.findRelated({ viewerId, isAdmin, offer: { ...move, id: reference.id }, page: 1, limit: 100 })

    const owner = await related(TEST_USER_ID, false)
    const stranger = await related(SECOND_USER_ID, false)
    const admin = await related(SECOND_USER_ID, true)
    const ids = (page: typeof owner) => page.data.map((offer) => offer.id)

    expect(ids(owner)).toEqual(expect.arrayContaining([reverse.id, privateOffer.id]))
    expect(ids(stranger)).not.toContain(privateOffer.id)
    expect(ids(stranger)).not.toContain(reverse.id)
    expect(ids(admin)).toEqual(expect.arrayContaining([reverse.id, privateOffer.id]))
    expect(ids(admin)).not.toContain(reference.id)
    expect(ids(admin)).not.toContain(closed.id)
    expect(admin.data.find((offer) => offer.id === privateOffer.id)).not.toHaveProperty('message')
  })

  it('paginates related offers by creation time and id', async () => {
    const move = { occurrenceId, occurrenceYear, fromClassId, toClassId }
    const where = { ...move, creatorId: TEST_USER_ID, type: 'MARKETPLACE' } as const
    const reference = await db.orm.public.ExchangeRequest.create(where)
    const earlier = await db.orm.public.ExchangeRequest.create({
      ...where,
      createdAt: Temporal.Instant.from('2025-01-01T00:00:00Z'),
    })
    const tied = await db.orm.public.ExchangeRequest.createAll(
      Array.from({ length: 2 }, () => ({
        ...where,
        createdAt: Temporal.Instant.from('2025-01-02T00:00:00Z'),
      })),
    )
    const [newest, next] = tied
      .map(({ id }) => id)
      .sort()
      .reverse()
    const readPage = async (page: number) => {
      const { data, ...pagination } = await exchanges.findRelated({
        viewerId: TEST_USER_ID,
        isAdmin: false,
        offer: reference,
        page,
        limit: 2,
      })
      return { ...pagination, ids: data.map(({ id }) => id) }
    }

    expect(await readPage(1)).toEqual({ current: 1, hasNext: true, hasPrevious: false, ids: [newest, next] })
    expect(await readPage(2)).toEqual({ current: 2, hasNext: false, hasPrevious: true, ids: [earlier.id] })
    expect(await readPage(3)).toEqual({ current: 3, hasNext: false, hasPrevious: true, ids: [] })
  })

  it('excludes disjoint classes and offers from another occurrence', async () => {
    const move = { occurrenceId, occurrenceYear, fromClassId, toClassId }
    const market = { creatorId: TEST_USER_ID, type: 'MARKETPLACE' } as const
    const reference = await db.orm.public.ExchangeRequest.create({ ...market, ...move })
    const extraClasses = await db.orm.public.Class.createAll([
      { occurrenceId, occurrenceYear, name: 'DB Exchange Test A' },
      { occurrenceId, occurrenceYear, name: 'DB Exchange Test B' },
    ])
    const extraIds = extraClasses.map(({ id }) => id)

    try {
      const otherClasses = await db.orm.public.Class.where((row) => row.occurrenceId.neq(occurrenceId))
        .orderBy([(row) => row.occurrenceId.asc(), (row) => row.occurrenceYear.asc(), (row) => row.id.asc()])
        .all()
      const otherFrom = otherClasses.find((row, index) => {
        const next = otherClasses[index + 1]
        return next?.occurrenceId === row.occurrenceId && next.occurrenceYear === row.occurrenceYear
      })
      if (!otherFrom) throw new Error('Expected a second class pair in the demo catalog')
      const otherTo = otherClasses[otherClasses.indexOf(otherFrom) + 1]

      const disjoint = await db.orm.public.ExchangeRequest.create({
        ...market,
        ...move,
        fromClassId: extraIds[0],
        toClassId: extraIds[1],
      })
      const shared = await db.orm.public.ExchangeRequest.create({ ...market, ...move, toClassId: extraIds[0] })
      const otherOccurrence = await db.orm.public.ExchangeRequest.create({
        ...market,
        occurrenceId: otherFrom.occurrenceId,
        occurrenceYear: otherFrom.occurrenceYear,
        fromClassId: otherFrom.id,
        toClassId: otherTo.id,
      })

      const { data } = await exchanges.findRelated({
        viewerId: TEST_USER_ID,
        isAdmin: false,
        offer: reference,
        page: 1,
        limit: 100,
      })

      const ids = data.map(({ id }) => id)
      expect(ids).toContain(shared.id)
      expect(ids).not.toContain(disjoint.id)
      expect(ids).not.toContain(otherOccurrence.id)
    } finally {
      await removeTestOffers()
      await db.orm.public.Class.where((row) => row.id.in(extraIds)).deleteAll()
    }
  })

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

  describe('regression #1006', () => {
    it('refuses to materialise a cycle for an already matched offer without a cycle', async () => {
      // A matched offer with no cycle or source link must still be refused by
      // the status check alone; otherwise a loose materialisation could mint a
      // second active cycle for it.
      const offer = await createTestOffer('MARKETPLACE')
      await db.orm.public.ExchangeRequest.where({ id: offer.id }).update({ status: 'MATCHED' })
      const before = await exchangeTableCounts()

      const outcome = await exchanges.materialiseCycle({
        offerId: offer.id,
        secondParticipantId: SECOND_USER_ID,
        origin: 'MARKETPLACE',
      })

      expect(outcome).toEqual({ kind: 'offer-not-open', status: 'MATCHED' })
      expect(await exchangeTableCounts()).toEqual(before)
      expect(await exchanges.findById(offer.id)).toMatchObject({
        status: 'MATCHED',
        targetUserId: null,
        cycle: null,
      })
    })
  })

  it('lets only one of two concurrent materialisations create a cycle', async () => {
    const offer = await createTestOffer('MARKETPLACE')
    const before = await exchangeTableCounts()

    const holder = await holdTransactionLock(async (tx) => {
      await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
    })
    const first = exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })
    const second = exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })

    await waitForLockWaiters(holder.xid, {
      minimum: 2,
      onTimeout: 'both materialisations never blocked on the offer lock',
    })
    holder.release()
    const [, firstOutcome, secondOutcome] = await raceWithoutDeadlock([holder.result, first, second] as const)

    expect([firstOutcome.kind, secondOutcome.kind].sort()).toEqual(['created', 'cycle-already-exists'])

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

  /** Creates a marketplace offer and claims it for `SECOND_USER_ID`. */
  async function createClaimedOffer() {
    const offer = await createTestOffer('MARKETPLACE')
    const outcome = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })
    if (outcome.kind !== 'created') throw new Error(`Could not claim offer: ${outcome.kind}`)
    return { offer, cycle: outcome.cycle }
  }

  async function itemRows(cycleId: string) {
    return db.orm.public.ExchangeItem.where({ cycleId }).select('userId', 'status', 'statusReason', 'acceptedAt').all()
  }

  /** Writes the rows a completing `acceptCycle` commits for one participant. */
  async function completeAcceptance(tx: TransactionClient, cycleId: string, userId: string): Promise<void> {
    const now = Temporal.Now.instant()
    await tx.orm.public.ExchangeItem.where({ cycleId, userId, status: 'PENDING' }).updateAndCount({
      status: 'ACCEPTED',
      acceptedAt: now,
    })
    await tx.orm.public.ExchangeParticipant.where({ cycleId, userId }).update({ acceptedAt: now })
    await tx.orm.public.ExchangeCycle.where({ id: cycleId }).update({ status: 'ACCEPTED' })
  }

  /** Writes the rows a winning cancellation or withdrawal commits. */
  async function completeCancellation(
    tx: TransactionClient,
    offerId: string,
    cycleId: string,
    reason: string,
    offerStatus: 'CANCELLED' | 'OPEN',
  ): Promise<void> {
    await tx.orm.public.ExchangeItem.where({ cycleId }).updateAndCount({
      status: 'CANCELLED',
      statusReason: reason,
    })
    await tx.orm.public.ExchangeCycle.where({ id: cycleId }).update({ status: 'CANCELLED' })
    await tx.orm.public.ExchangeRequest.where({ id: offerId }).update(
      offerStatus === 'CANCELLED' ? { status: 'CANCELLED' } : { status: 'OPEN', targetUserId: null },
    )
  }

  /** Commits a fresh claim for `offer`, replacing the previous cycle. */
  async function completeReclaim(tx: TransactionClient, offerId: string, previousCycleId: string): Promise<string> {
    await tx.orm.public.ExchangeItem.where({ cycleId: previousCycleId }).updateAndCount({
      status: 'CANCELLED',
      statusReason: 'Claim withdrawn',
    })
    await tx.orm.public.ExchangeCycle.where({ id: previousCycleId }).update({ status: 'CANCELLED' })

    const replacement = await tx.orm.public.ExchangeCycle.select('id').create({
      origin: 'MARKETPLACE',
      status: 'PENDING',
      adminState: 'UNTREATED',
    })
    await tx.orm.public.ExchangeCycleSource.create({ cycleId: replacement.id, requestId: offerId })
    await tx.orm.public.ExchangeParticipant.createAll([
      { cycleId: replacement.id, userId: TEST_USER_ID },
      { cycleId: replacement.id, userId: SECOND_USER_ID },
    ])
    await tx.orm.public.ExchangeItem.createAll([
      {
        cycleId: replacement.id,
        userId: TEST_USER_ID,
        occurrenceId,
        occurrenceYear,
        fromClassId,
        toClassId,
      },
      {
        cycleId: replacement.id,
        userId: SECOND_USER_ID,
        occurrenceId,
        occurrenceYear,
        fromClassId: toClassId,
        toClassId: fromClassId,
      },
    ])
    return replacement.id
  }

  it('cancels an open offer without touching any cycle', async () => {
    const offer = await createTestOffer('MARKETPLACE')
    const before = await exchangeTableCounts()

    const outcome = await exchanges.cancelOffer({ offerId: offer.id, reason: 'test' })

    expect(outcome).toMatchObject({ kind: 'cancelled', offer: { status: 'CANCELLED', cycle: null } })
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('cancels the cycle and every item with the reason, keeping every row', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const before = await exchangeTableCounts()

    const outcome = await exchanges.cancelOffer({
      offerId: offer.id,
      reason: 'Cancelled by the offer creator',
    })

    expect(outcome).toMatchObject({
      kind: 'cancelled',
      offer: { status: 'CANCELLED', targetUserId: SECOND_USER_ID, cycle: { id: cycle.id, status: 'CANCELLED' } },
    })
    const items = await itemRows(cycle.id)
    expect(items.map((item) => [item.status, item.statusReason])).toEqual([
      ['CANCELLED', 'Cancelled by the offer creator'],
      ['CANCELLED', 'Cancelled by the offer creator'],
    ])
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('refuses to cancel an accepted cycle or a closed offer', async () => {
    const { offer } = await createClaimedOffer()
    await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })
    await exchanges.acceptCycle({ offerId: offer.id, userId: SECOND_USER_ID })

    expect(await exchanges.cancelOffer({ offerId: offer.id, reason: 'test' })).toEqual({
      kind: 'cycle-accepted',
    })

    const closed = await createTestOffer('URGENT')
    await exchanges.cancelOffer({ offerId: closed.id, reason: 'test' })
    expect(await exchanges.cancelOffer({ offerId: closed.id, reason: 'test' })).toEqual({
      kind: 'offer-closed',
      status: 'CANCELLED',
    })
  })

  it('withdraws a claim, reopening the offer so it can be claimed again', async () => {
    const { offer, cycle } = await createClaimedOffer()

    const outcome = await exchanges.withdrawClaim({
      offerId: offer.id,
      reason: 'Claim withdrawn by the claimer',
      cycleId: cycle.id,
    })

    expect(outcome).toMatchObject({ kind: 'withdrawn', offer: { status: 'OPEN', targetUserId: null } })
    const items = await itemRows(cycle.id)
    expect(items.map((item) => [item.status, item.statusReason])).toEqual([
      ['CANCELLED', 'Claim withdrawn by the claimer'],
      ['CANCELLED', 'Claim withdrawn by the claimer'],
    ])

    const reclaimed = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })
    expect(reclaimed).toMatchObject({ kind: 'created', cycle: { status: 'PENDING' } })
    if (reclaimed.kind === 'created') expect(reclaimed.cycle.id).not.toBe(cycle.id)
    const old = await db.orm.public.ExchangeCycle.where({ id: cycle.id }).select('status').first()
    expect(old?.status).toBe('CANCELLED')
  })

  it('refuses to withdraw from an unclaimed offer or an accepted cycle', async () => {
    const { offer, cycle } = await createClaimedOffer()
    await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })
    await exchanges.acceptCycle({ offerId: offer.id, userId: SECOND_USER_ID })
    const open = await createTestOffer('URGENT')

    expect(await exchanges.withdrawClaim({ offerId: offer.id, reason: 'test', cycleId: cycle.id })).toEqual({
      kind: 'cycle-accepted',
    })
    expect(await exchanges.withdrawClaim({ offerId: open.id, reason: 'test', cycleId: null })).toEqual({
      kind: 'no-live-cycle',
    })
  })

  it('refuses a withdrawal authorised against a claim that was replaced, keeping the new claim', async () => {
    // The request read the offer while the first claim held it; by the time it
    // takes the lock, the same claimer has withdrawn and claimed it again.
    const { offer, cycle: first } = await createClaimedOffer()
    await exchanges.withdrawClaim({ offerId: offer.id, reason: 'test', cycleId: first.id })
    const reclaimed = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })
    if (reclaimed.kind !== 'created') throw new Error(`Could not reclaim offer: ${reclaimed.kind}`)
    const before = await exchangeTableCounts()

    const outcome = await exchanges.withdrawClaim({
      offerId: offer.id,
      reason: 'Claim withdrawn by the claimer',
      cycleId: first.id,
    })

    expect(outcome).toEqual({ kind: 'claim-changed' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: reclaimed.cycle.id, status: 'PENDING' },
    })
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('refuses to accept a swap that replaced the one the caller named', async () => {
    const { offer, cycle: first } = await createClaimedOffer()
    await exchanges.withdrawClaim({ offerId: offer.id, reason: 'test', cycleId: first.id })
    const reclaimed = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })
    if (reclaimed.kind !== 'created') throw new Error(`Could not reclaim offer: ${reclaimed.kind}`)

    const accept = (cycleId: string) => exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID, cycleId })

    expect(await accept(first.id)).toEqual({ kind: 'claim-changed' })
    expect((await itemRows(reclaimed.cycle.id)).every((item) => item.status === 'PENDING')).toBe(true)
    expect(await accept(reclaimed.cycle.id)).toMatchObject({ kind: 'accepted', cycle: { id: reclaimed.cycle.id } })
  })

  it('accepts one side, mirroring the timestamp on the participant, and keeps the cycle pending', async () => {
    const { offer, cycle } = await createClaimedOffer()

    const outcome = await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })

    expect(outcome).toMatchObject({ kind: 'accepted', cycle: { id: cycle.id, status: 'PENDING' } })
    const items = await itemRows(cycle.id)
    const own = items.find((item) => item.userId === TEST_USER_ID)
    const other = items.find((item) => item.userId === SECOND_USER_ID)
    expect(own?.status).toBe('ACCEPTED')
    expect(other).toMatchObject({ status: 'PENDING', acceptedAt: null })

    const participant = await db.orm.public.ExchangeParticipant.where({ cycleId: cycle.id, userId: TEST_USER_ID })
      .select('acceptedAt')
      .first()
    expect(participant?.acceptedAt?.epochMilliseconds).toBe(own?.acceptedAt?.epochMilliseconds)
  })

  it('writes nothing on a repeated accept', async () => {
    const { offer } = await createClaimedOffer()

    const first = await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })
    const second = await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })

    expect(second).toEqual(first)
  })

  it('ends accepted when both participants accept at the same time', async () => {
    const { offer, cycle } = await createClaimedOffer()

    const holder = await holdTransactionLock(async (tx) => {
      await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
    })
    const first = exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })
    const second = exchanges.acceptCycle({ offerId: offer.id, userId: SECOND_USER_ID })

    await waitForLockWaiters(holder.xid, {
      minimum: 2,
      onTimeout: 'both participant accepts never blocked on the offer lock',
    })
    holder.release()
    const [, firstOutcome, secondOutcome] = await raceWithoutDeadlock([holder.result, first, second] as const)

    // The second accept to commit reports the cycle as accepted.
    expect(
      [firstOutcome, secondOutcome].map((outcome) => (outcome.kind === 'accepted' ? outcome.cycle.status : null)),
    ).toContain('ACCEPTED')
    const row = await db.orm.public.ExchangeCycle.where({ id: cycle.id }).select('status').first()
    expect(row?.status).toBe('ACCEPTED')
  })

  it('answers cycle-accepted when cancelOffer loses to a completing acceptance', async () => {
    const { offer, cycle } = await createClaimedOffer()
    await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })
    const before = await exchangeTableCounts()

    const acceptance = await holdTransactionLock(
      async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
      },
      async (tx) => {
        await completeAcceptance(tx, cycle.id, SECOND_USER_ID)
      },
    )
    const cancelling = exchanges.cancelOffer({ offerId: offer.id, reason: 'Cancelled by the offer creator' })

    await waitForLockWaiters(acceptance.xid, { onTimeout: 'cancelOffer never blocked on the offer lock' })
    acceptance.release()
    const [, outcome] = await raceWithoutDeadlock([acceptance.result, cancelling] as const)

    expect(outcome).toEqual({ kind: 'cycle-accepted' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: cycle.id, status: 'ACCEPTED' },
    })
    expect((await itemRows(cycle.id)).every((item) => item.status === 'ACCEPTED')).toBe(true)
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('answers no-live-cycle when acceptCycle loses to a cancellation', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const reason = 'Cancelled by the offer creator'
    const before = await exchangeTableCounts()

    const cancellation = await holdTransactionLock(
      async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
      },
      async (tx) => {
        await completeCancellation(tx, offer.id, cycle.id, reason, 'CANCELLED')
      },
    )
    const accepting = exchanges.acceptCycle({ offerId: offer.id, userId: SECOND_USER_ID })

    await waitForLockWaiters(cancellation.xid, { onTimeout: 'acceptCycle never blocked on the offer lock' })
    cancellation.release()
    const [, outcome] = await raceWithoutDeadlock([cancellation.result, accepting] as const)

    expect(outcome).toEqual({ kind: 'no-live-cycle' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'CANCELLED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: cycle.id, status: 'CANCELLED' },
    })
    const items = await itemRows(cycle.id)
    expect(items.every((item) => item.status === 'CANCELLED' && item.statusReason === reason)).toBe(true)
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('answers cycle-accepted when withdrawClaim loses to a completing acceptance', async () => {
    const { offer, cycle } = await createClaimedOffer()
    await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })
    const before = await exchangeTableCounts()

    const acceptance = await holdTransactionLock(
      async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
      },
      async (tx) => {
        await completeAcceptance(tx, cycle.id, SECOND_USER_ID)
      },
    )
    const withdrawing = exchanges.withdrawClaim({
      offerId: offer.id,
      reason: 'Claim withdrawn by the claimer',
      cycleId: cycle.id,
    })

    await waitForLockWaiters(acceptance.xid, { onTimeout: 'withdrawClaim never blocked on the offer lock' })
    acceptance.release()
    const [, outcome] = await raceWithoutDeadlock([acceptance.result, withdrawing] as const)

    expect(outcome).toEqual({ kind: 'cycle-accepted' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: cycle.id, status: 'ACCEPTED' },
    })
    expect((await itemRows(cycle.id)).every((item) => item.status === 'ACCEPTED')).toBe(true)
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('answers no-live-cycle when acceptCycle loses to a claim withdrawal', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const reason = 'Claim withdrawn by the claimer'
    const before = await exchangeTableCounts()

    const withdrawal = await holdTransactionLock(
      async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
      },
      async (tx) => {
        await completeCancellation(tx, offer.id, cycle.id, reason, 'OPEN')
      },
    )
    const accepting = exchanges.acceptCycle({ offerId: offer.id, userId: SECOND_USER_ID })

    await waitForLockWaiters(withdrawal.xid, { onTimeout: 'acceptCycle never blocked on the offer lock' })
    withdrawal.release()
    const [, outcome] = await raceWithoutDeadlock([withdrawal.result, accepting] as const)

    expect(outcome).toEqual({ kind: 'no-live-cycle' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'OPEN',
      targetUserId: null,
      cycle: null,
    })
    const storedCycle = await db.orm.public.ExchangeCycle.where({ id: cycle.id }).select('status').first()
    expect(storedCycle?.status).toBe('CANCELLED')
    const items = await itemRows(cycle.id)
    expect(items.every((item) => item.status === 'CANCELLED' && item.statusReason === reason)).toBe(true)
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('answers cycle-accepted when revalidateCycle loses to a completing acceptance', async () => {
    const { offer, cycle } = await createClaimedOffer()
    await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })
    const before = await exchangeTableCounts()

    const acceptance = await holdTransactionLock(
      async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
      },
      async (tx) => {
        await completeAcceptance(tx, cycle.id, SECOND_USER_ID)
      },
    )
    const revalidating = exchanges.revalidateCycle({
      offerId: offer.id,
      cycleId: cycle.id,
      invalidItems: [
        {
          userId: SECOND_USER_ID,
          occurrenceId,
          occurrenceYear,
          reason: 'Participant is no longer enrolled in the class they give up',
        },
      ],
      cancellationReason: 'Cycle cancelled because a move became invalid',
    })

    await waitForLockWaiters(acceptance.xid, { onTimeout: 'revalidateCycle never blocked on the offer lock' })
    acceptance.release()
    const [, outcome] = await raceWithoutDeadlock([acceptance.result, revalidating] as const)

    expect(outcome).toEqual({ kind: 'cycle-accepted' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      cycle: { id: cycle.id, status: 'ACCEPTED', lastValidatedAt: null },
    })
    expect((await itemRows(cycle.id)).every((item) => item.status === 'ACCEPTED')).toBe(true)
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('answers no-live-cycle when revalidateCycle loses to a cancellation', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const reason = 'Cancelled by the offer creator'
    const before = await exchangeTableCounts()

    const cancellation = await holdTransactionLock(
      async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
      },
      async (tx) => {
        await completeCancellation(tx, offer.id, cycle.id, reason, 'CANCELLED')
      },
    )
    const revalidating = exchanges.revalidateCycle({
      offerId: offer.id,
      cycleId: cycle.id,
      invalidItems: [
        {
          userId: TEST_USER_ID,
          occurrenceId,
          occurrenceYear,
          reason: 'Participant is no longer enrolled in the class they give up',
        },
      ],
      cancellationReason: 'Cycle cancelled because a move became invalid',
    })

    await waitForLockWaiters(cancellation.xid, { onTimeout: 'revalidateCycle never blocked on the offer lock' })
    cancellation.release()
    const [, outcome] = await raceWithoutDeadlock([cancellation.result, revalidating] as const)

    expect(outcome).toEqual({ kind: 'no-live-cycle' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'CANCELLED',
      cycle: { id: cycle.id, status: 'CANCELLED', lastValidatedAt: null },
    })
    const items = await itemRows(cycle.id)
    expect(items.every((item) => item.status === 'CANCELLED' && item.statusReason === reason)).toBe(true)
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('answers cycle-changed when revalidateCycle races a replacement cycle', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const before = await exchangeTableCounts()

    const replacement = await holdTransactionLock(
      async (tx) => {
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).forNoKeyUpdate().select('id').first()
      },
      async (tx) => completeReclaim(tx, offer.id, cycle.id),
    )
    const revalidating = exchanges.revalidateCycle({
      offerId: offer.id,
      cycleId: cycle.id,
      invalidItems: [
        {
          userId: TEST_USER_ID,
          occurrenceId,
          occurrenceYear,
          reason: 'Participant is no longer enrolled in the class they give up',
        },
      ],
      cancellationReason: 'Cycle cancelled because a move became invalid',
    })

    await waitForLockWaiters(replacement.xid, { onTimeout: 'revalidateCycle never blocked on the offer lock' })
    replacement.release()
    const [replacementCycleId, outcome] = await raceWithoutDeadlock([replacement.result, revalidating] as const)

    expect(outcome).toEqual({ kind: 'cycle-changed' })
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: replacementCycleId, status: 'PENDING', lastValidatedAt: null },
    })
    expect((await itemRows(replacementCycleId)).every((item) => item.status === 'PENDING')).toBe(true)

    const oldCycle = await db.orm.public.ExchangeCycle.where({ id: cycle.id })
      .select('status', 'lastValidatedAt')
      .first()
    expect(oldCycle).toMatchObject({ status: 'CANCELLED', lastValidatedAt: null })

    const after = await exchangeTableCounts()
    expect(after).toEqual({
      cycles: before.cycles + 1,
      participants: before.participants + 2,
      items: before.items + 2,
      sources: before.sources + 1,
    })
  })

  async function registerVerification(cycleId: string, userId: string, expiresAt = new Date('2100-01-01')) {
    const { token, hash } = createExchangeVerificationToken(userId, expiresAt)
    await db.orm.public.ExchangeParticipant.where({ cycleId, userId }).update({ verificationTokenHash: hash })
    return token
  }

  const verify = createVerifyExchange({
    exchanges,
    verifyFreshEnrollments: async () => ({ kind: 'ok' }),
  })

  it('resolves a verification target with its cycle moves without writing', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const expiresAt = new Date('2100-01-01')
    const { hash } = createExchangeVerificationToken(SECOND_USER_ID, expiresAt)
    await db.orm.public.ExchangeParticipant.where({ cycleId: cycle.id, userId: SECOND_USER_ID }).update({
      verificationTokenHash: hash,
    })

    const target = await exchanges.resolveVerificationTarget({
      hash,
      userId: SECOND_USER_ID,
      expiresAt: expiresAt.getTime(),
    })

    expect(target.kind).toBe('ok')
    if (target.kind !== 'ok') return
    expect(target.cycleId).toBe(cycle.id)
    expect(target.items).toHaveLength(2)
    expect(target.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: TEST_USER_ID, fromClassId }),
        expect.objectContaining({ userId: SECOND_USER_ID, fromClassId: toClassId }),
      ]),
    )
    expect(await itemRows(cycle.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: TEST_USER_ID, status: 'PENDING' }),
        expect.objectContaining({ userId: SECOND_USER_ID, status: 'PENDING' }),
      ]),
    )
    expect(await exchanges.findById(offer.id)).toMatchObject({ cycle: { status: 'PENDING' } })
  })

  it('registers links independently and replaces only the recipient’s link on resend', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const original = await registerVerification(cycle.id, TEST_USER_ID)
    const other = await registerVerification(cycle.id, SECOND_USER_ID)
    const replacement = await registerVerification(cycle.id, TEST_USER_ID)

    expect(await verify(original)).toEqual({ kind: 'token-not-found' })
    expect(await verify(replacement)).toEqual({ kind: 'verified' })
    const items = await itemRows(cycle.id)
    expect(items.find(({ userId }) => userId === TEST_USER_ID)).toMatchObject({ status: 'ACCEPTED' })
    expect(items.find(({ userId }) => userId === SECOND_USER_ID)).toMatchObject({ status: 'PENDING', acceptedAt: null })
    expect(await exchanges.findById(offer.id)).toMatchObject({ cycle: { status: 'PENDING' } })

    expect(await verify(other)).toEqual({ kind: 'verified' })
    expect(await exchanges.findById(offer.id)).toMatchObject({ cycle: { status: 'ACCEPTED' } })
    expect(await verify(replacement)).toEqual({ kind: 'token-used' })
    expect(await verify(other)).toEqual({ kind: 'token-used' })
  })

  it('confirms only the intended participant and writes once across simultaneous link requests', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const token = await registerVerification(cycle.id, SECOND_USER_ID)

    const holder = await holdTransactionLock(async (tx) => {
      await tx.orm.public.ExchangeCycle.where({ id: cycle.id }).forNoKeyUpdate().select('id').first()
    })
    const first = verify(token)
    const second = verify(token)

    await waitForLockWaiters(holder.xid, {
      minimum: 2,
      onTimeout: 'both verification requests never blocked on the cycle lock',
    })
    holder.release()
    const [, firstResult, secondResult] = await raceWithoutDeadlock([holder.result, first, second] as const)
    expect([firstResult.kind, secondResult.kind].sort()).toEqual(['token-used', 'verified'])

    const items = await itemRows(cycle.id)
    const recipient = items.find((item) => item.userId === SECOND_USER_ID)
    expect(recipient).toMatchObject({ status: 'ACCEPTED' })
    expect(items.find((item) => item.userId === TEST_USER_ID)).toMatchObject({ status: 'PENDING', acceptedAt: null })

    const participant = await db.orm.public.ExchangeParticipant.where({ cycleId: cycle.id, userId: SECOND_USER_ID })
      .select('acceptedAt')
      .first()
    expect(participant?.acceptedAt?.epochMilliseconds).toBe(recipient?.acceptedAt?.epochMilliseconds)
    expect(await exchanges.findById(offer.id)).toMatchObject({ cycle: { status: 'PENDING' } })

    expect(await verify(token)).toEqual({ kind: 'token-used' })
    expect(await itemRows(cycle.id)).toEqual(items)
  })

  it('serializes email verification with session acceptance of the other participant', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const token = await registerVerification(cycle.id, SECOND_USER_ID)

    const holder = await holdTransactionLock(async (tx) => {
      await tx.orm.public.ExchangeCycle.where({ id: cycle.id }).forNoKeyUpdate().select('id').first()
    })
    const verifying = verify(token)
    const accepting = exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })

    await waitForLockWaiters(holder.xid, {
      minimum: 2,
      onTimeout: 'verification and acceptance never both blocked on the cycle lock',
    })
    holder.release()
    const [, verified, accepted] = await raceWithoutDeadlock([holder.result, verifying, accepting] as const)

    expect(verified.kind).toBe('verified')
    expect(accepted.kind).toBe('accepted')
    expect(await exchanges.findById(offer.id)).toMatchObject({ cycle: { status: 'ACCEPTED' } })
  })

  it('reports an accepted link as used after expiry and after cancellation', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const token = await registerVerification(cycle.id, SECOND_USER_ID)
    expect(await verify(token)).toEqual({ kind: 'verified' })
    const acceptedItems = await itemRows(cycle.id)

    const clock = spyOn(Temporal.Now, 'instant').mockReturnValue(Temporal.Instant.from('2100-01-01T00:00:00Z'))
    try {
      expect(await verify(token)).toEqual({ kind: 'token-used' })
    } finally {
      clock.mockRestore()
    }
    expect(await itemRows(cycle.id)).toEqual(acceptedItems)

    expect(await exchanges.cancelOffer({ offerId: offer.id, reason: 'test' })).toMatchObject({ kind: 'cancelled' })
    const cancelled = await exchanges.findById(offer.id)
    expect(await verify(token)).toEqual({ kind: 'token-used' })
    expect(await exchanges.findById(offer.id)).toEqual(cancelled)
  })

  it('reports a current link as used after the recipient accepts through their session', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const token = await registerVerification(cycle.id, SECOND_USER_ID)
    expect(await exchanges.acceptCycle({ offerId: offer.id, userId: SECOND_USER_ID })).toMatchObject({
      kind: 'accepted',
    })
    const items = await itemRows(cycle.id)

    expect(await verify(token)).toEqual({ kind: 'token-used' })
    expect(await itemRows(cycle.id)).toEqual(items)
  })

  it('rejects tampered, expired, and cancelled links without confirming participation', async () => {
    const { offer, cycle } = await createClaimedOffer()
    const expiredToken = await registerVerification(cycle.id, SECOND_USER_ID, new Date('2000-01-01'))
    const before = await itemRows(cycle.id)

    const [secret, recipient, expiry] = expiredToken.split('.')
    const otherRecipient = Buffer.from(TEST_USER_ID, 'utf8').toString('base64url')
    expect(await verify(`${secret}.${otherRecipient}.${expiry}`)).toEqual({ kind: 'token-not-found' })
    expect(await verify(`${secret}.${recipient}.4102444800000`)).toEqual({ kind: 'token-not-found' })
    expect(await verify(expiredToken)).toEqual({ kind: 'token-expired', exchangeId: offer.id, cycleId: cycle.id })
    expect(await itemRows(cycle.id)).toEqual(before)

    const token = await registerVerification(cycle.id, SECOND_USER_ID)
    await exchanges.cancelOffer({ offerId: offer.id, reason: 'test' })
    expect(await verify(token)).toEqual({ kind: 'cycle-unavailable' })
    const expiredAfterCancel = await registerVerification(cycle.id, SECOND_USER_ID, new Date('2000-01-01'))
    expect(await verify(expiredAfterCancel)).toEqual({ kind: 'cycle-unavailable' })
    expect((await itemRows(cycle.id)).every((item) => item.status === 'CANCELLED' && item.acceptedAt === null)).toBe(
      true,
    )
  })

  it('answers no-live-cycle and not-participant without writing', async () => {
    // Claimed first: an open offer with the same move would be a duplicate.
    const { offer } = await createClaimedOffer()
    const open = await createTestOffer('MARKETPLACE')
    const before = await exchangeTableCounts()

    expect(await exchanges.acceptCycle({ offerId: offer.id, userId: '900000099' })).toEqual({ kind: 'not-participant' })
    expect(await exchanges.acceptCycle({ offerId: open.id, userId: TEST_USER_ID })).toEqual({ kind: 'no-live-cycle' })
    expect(await exchangeTableCounts()).toEqual(before)
  })

  it('rewrites the justification of an open urgent offer', async () => {
    const offer = await createTestOffer('URGENT')

    const outcome = await exchanges.updateMessage({ offerId: offer.id, message: 'Updated justification' })

    if (outcome.kind !== 'updated') throw new Error(`Could not update the message: ${outcome.kind}`)
    expect(outcome.offer).toMatchObject({ status: 'OPEN', message: 'Updated justification' })
    const stored = await db.orm.public.ExchangeRequest.where({ id: offer.id }).select('message').first()
    expect(stored?.message).toBe('Updated justification')
  })

  it('refuses a marketplace offer without writing', async () => {
    const marketplace = await createTestOffer('MARKETPLACE')

    expect(await exchanges.updateMessage({ offerId: marketplace.id, message: 'x' })).toEqual({
      kind: 'not-urgent',
      type: 'MARKETPLACE',
    })

    const stored = await db.orm.public.ExchangeRequest.where({ id: marketplace.id }).select('message').first()
    expect(stored?.message).toBeNull()
  })

  it('refuses a closed urgent offer and an unknown offer without writing', async () => {
    const urgent = await createTestOffer('URGENT')
    await db.orm.public.ExchangeRequest.where({ id: urgent.id }).update({ status: 'MATCHED' })

    expect(await exchanges.updateMessage({ offerId: urgent.id, message: 'x' })).toEqual({
      kind: 'offer-not-open',
      status: 'MATCHED',
    })
    expect(await exchanges.updateMessage({ offerId: '00000000-0000-4000-8000-000000000000', message: 'x' })).toEqual({
      kind: 'offer-not-found',
    })

    const stored = await db.orm.public.ExchangeRequest.where({ id: urgent.id }).select('message').first()
    expect(stored?.message).toBe('Database materialisation test')
  })

  it('validates a live cycle, bumping only lastValidatedAt', async () => {
    const { offer, cycle } = await createClaimedOffer()

    const outcome = await exchanges.revalidateCycle({
      offerId: offer.id,
      cycleId: cycle.id,
      invalidItems: [],
      cancellationReason: 'Cycle cancelled because a move became invalid',
    })

    if (outcome.kind !== 'validated') throw new Error(`Could not revalidate the cycle: ${outcome.kind}`)
    expect(outcome.cycle).toMatchObject({ id: cycle.id, status: 'PENDING' })
    expect(outcome.cycle.lastValidatedAt).not.toBeNull()
    expect(outcome.cycle.items.every((item) => item.status === 'PENDING')).toBe(true)

    const stored = await db.orm.public.ExchangeCycle.where({ id: cycle.id }).select('status', 'lastValidatedAt').first()
    expect(stored?.status).toBe('PENDING')
    expect(stored?.lastValidatedAt).not.toBeNull()
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      cycle: { id: cycle.id, status: 'PENDING' },
    })
  })

  it('invalidates the failing move, cancels the rest and the offer, and skips the timestamp', async () => {
    const { offer, cycle } = await createClaimedOffer()

    const outcome = await exchanges.revalidateCycle({
      offerId: offer.id,
      cycleId: cycle.id,
      invalidItems: [
        {
          userId: TEST_USER_ID,
          occurrenceId,
          occurrenceYear,
          reason: 'Participant is no longer enrolled in the class they give up',
        },
      ],
      cancellationReason: 'Cycle cancelled because a move became invalid',
    })

    if (outcome.kind !== 'invalidated') throw new Error(`Could not invalidate the cycle: ${outcome.kind}`)
    expect(outcome.cycle).toMatchObject({ id: cycle.id, status: 'CANCELLED', lastValidatedAt: null })

    const items = await itemRows(cycle.id)
    expect(items.find((item) => item.userId === TEST_USER_ID)).toMatchObject({
      status: 'INVALID',
      statusReason: 'Participant is no longer enrolled in the class they give up',
    })
    expect(items.find((item) => item.userId === SECOND_USER_ID)).toMatchObject({
      status: 'CANCELLED',
      statusReason: 'Cycle cancelled because a move became invalid',
    })

    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'CANCELLED',
      cycle: { id: cycle.id, status: 'CANCELLED' },
    })
  })

  it('refuses a verdict authorised against an old cycle, keeping the new claim', async () => {
    // The request read the offer while the first claim held it; by the time it
    // takes the lock, the claim was withdrawn and the offer claimed again.
    const { offer, cycle: first } = await createClaimedOffer()
    await exchanges.withdrawClaim({ offerId: offer.id, reason: 'test', cycleId: first.id })
    const reclaimed = await exchanges.materialiseCycle({
      offerId: offer.id,
      secondParticipantId: SECOND_USER_ID,
      origin: 'MARKETPLACE',
    })
    if (reclaimed.kind !== 'created') throw new Error(`Could not reclaim offer: ${reclaimed.kind}`)
    const before = await exchangeTableCounts()

    const outcome = await exchanges.revalidateCycle({
      offerId: offer.id,
      cycleId: first.id,
      invalidItems: [],
      cancellationReason: 'Cycle cancelled because a move became invalid',
    })

    expect(outcome).toEqual({ kind: 'cycle-changed' })
    expect(await exchangeTableCounts()).toEqual(before)
    expect(await exchanges.findById(offer.id)).toMatchObject({
      status: 'MATCHED',
      targetUserId: SECOND_USER_ID,
      cycle: { id: reclaimed.cycle.id, status: 'PENDING', lastValidatedAt: null },
    })
  })

  it('answers no-live-cycle and cycle-accepted without writing', async () => {
    const { offer, cycle } = await createClaimedOffer()
    await exchanges.acceptCycle({ offerId: offer.id, userId: TEST_USER_ID })
    await exchanges.acceptCycle({ offerId: offer.id, userId: SECOND_USER_ID })
    const open = await createTestOffer('URGENT')
    const before = await exchangeTableCounts()

    expect(
      await exchanges.revalidateCycle({
        offerId: offer.id,
        cycleId: cycle.id,
        invalidItems: [],
        cancellationReason: 'Cycle cancelled because a move became invalid',
      }),
    ).toEqual({ kind: 'cycle-accepted' })

    expect(
      await exchanges.revalidateCycle({
        offerId: open.id,
        cycleId: '00000000-0000-4000-8000-000000000000',
        invalidItems: [],
        cancellationReason: 'Cycle cancelled because a move became invalid',
      }),
    ).toEqual({ kind: 'no-live-cycle' })

    expect(await exchangeTableCounts()).toEqual(before)
  })
})
