import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'

import type { NewDirectExchange, NewDirectExchangeItem } from '@/domain/ports/exchange.repository'
import { db } from '@/infrastructure/database/prisma'
import {
  DIRECT_EXCHANGE_REPLACED_REASON,
  createExchangeRepository,
} from '@/infrastructure/database/repositories/prisma-exchange.repository'

import { type ClassRow, createTestUsers, deleteTestUsers, describeDb, listClasses } from './support/db-test-utils'

const CREATOR_ID = '900000011'
const OTHER_ID = '900000012'
const USER_IDS = [CREATOR_ID, OTHER_ID]

describeDb('direct exchange creation against the database', () => {
  const exchanges = createExchangeRepository({ db })
  /** Two classes of each of two occurrences, from the demo seeder. */
  let first: [ClassRow, ClassRow]
  let second: [ClassRow, ClassRow]

  const move = (userId: string, from: ClassRow, to: ClassRow): NewDirectExchangeItem => ({
    userId,
    occurrenceId: from.occurrenceId,
    occurrenceYear: from.occurrenceYear,
    fromClassId: from.id,
    toClassId: to.id,
  })

  /** The creator and the other student swap the two classes of each listed pair. */
  const swap = (...pairs: [ClassRow, ClassRow][]): NewDirectExchangeItem[] => [
    ...pairs.map(([a, b]) => move(CREATOR_ID, a, b)),
    ...pairs.map(([a, b]) => move(OTHER_ID, b, a)),
  ]

  const direct = (overrides: Partial<NewDirectExchange> = {}): NewDirectExchange => ({
    creatorId: CREATOR_ID,
    targetUserId: OTHER_ID,
    items: swap(first),
    replace: false,
    ...overrides,
  })

  /** Every cycle the test users take part in; cycles cascade to participants, items and sources. */
  async function removeTestExchanges() {
    const participations = await db.orm.public.ExchangeParticipant.where((row) => row.userId.in(USER_IDS))
      .select('cycleId')
      .all()
    if (participations.length > 0) {
      await db.orm.public.ExchangeCycle.where((cycle) =>
        cycle.id.in(participations.map((row) => row.cycleId)),
      ).deleteAll()
    }
    await db.orm.public.ExchangeRequest.where((request) => request.creatorId.in(USER_IDS)).deleteAll()
  }

  async function countRows() {
    const requests = await db.orm.public.ExchangeRequest.where((request) => request.creatorId.in(USER_IDS))
      .select('id')
      .all()
    const items = await db.orm.public.ExchangeItem.where((item) => item.userId.in(USER_IDS))
      .select('cycleId')
      .all()
    const participants = await db.orm.public.ExchangeParticipant.where((row) => row.userId.in(USER_IDS))
      .select('cycleId')
      .all()
    return { requests: requests.length, items: items.length, participants: participants.length }
  }

  /** True while a query is waiting on the transaction that holds the offer lock. */
  async function replacementWaitsFor(xid: string): Promise<boolean> {
    const plan = db.raw.sql`
      SELECT count(*)::int AS "waiting"
      FROM pg_locks
      WHERE NOT granted AND transactionid::text = ${xid}
    `
      .returnsRow({ waiting: 'pg/int4@1' })
      .build()
    const [row] = await db.runtime().query(plan)
    return (row?.waiting ?? 0) > 0
  }

  beforeAll(async () => {
    const byOccurrence = new Map<string, ClassRow[]>()
    for (const classRow of await listClasses()) {
      const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
      byOccurrence.set(key, [...(byOccurrence.get(key) ?? []), classRow])
    }
    const pairs = [...byOccurrence.values()].filter((list) => list.length >= 2)
    if (pairs.length < 2) throw new Error('Run `bun run db:seed:demo` before the database tests')
    first = [pairs[0][0], pairs[0][1]]
    second = [pairs[1][0], pairs[1][1]]

    await removeTestExchanges()
    await deleteTestUsers(USER_IDS)
    await createTestUsers([
      { id: CREATOR_ID, name: 'DB Direct Creator' },
      { id: OTHER_ID, name: 'DB Direct Other' },
    ])
  })

  beforeEach(removeTestExchanges)

  afterAll(async () => {
    await removeTestExchanges()
    await deleteTestUsers(USER_IDS)
  })

  it('writes the offer, its DIRECT cycle, both participants and two items', async () => {
    const result = await exchanges.createDirectExchange(direct())

    expect(result.kind).toBe('created')
    if (result.kind !== 'created') return

    expect(result.offer).toMatchObject({
      creatorId: CREATOR_ID,
      targetUserId: OTHER_ID,
      type: 'DIRECT',
      status: 'MATCHED',
      message: null,
      occurrenceId: first[0].occurrenceId,
      occurrenceYear: first[0].occurrenceYear,
      fromClassId: first[0].id,
      toClassId: first[1].id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', origin: 'DIRECT', lastValidatedAt: null },
    })
    expect(result.offer.cycle?.items).toHaveLength(2)
    expect(result.offer.cycle?.items.every((item) => item.status === 'PENDING' && item.acceptedAt === null)).toBe(true)

    const participants = await db.orm.public.ExchangeParticipant.where({ cycleId: result.offer.cycle?.id ?? '' })
      .select('userId', 'acceptedAt')
      .all()
    expect(participants.map((row) => row.userId).sort()).toEqual([CREATOR_ID, OTHER_ID])
    expect(participants.every((row) => row.acceptedAt === null)).toBe(true)

    expect(await exchanges.findById(result.offer.id)).toEqual(result.offer)
  })

  it('writes four items for a swap over two course units', async () => {
    const result = await exchanges.createDirectExchange(direct({ items: swap(first, second) }))

    expect(result.kind).toBe('created')
    if (result.kind !== 'created') return
    expect(result.offer.cycle?.items).toHaveLength(4)
    expect(await countRows()).toEqual({ requests: 1, items: 4, participants: 2 })
  })

  it('rolls every row back when one move cannot be written', async () => {
    // The second unit's move names a class of the first occurrence: the
    // composite FK rejects it after the offer, cycle and other rows were sent.
    const broken = swap(first, second)
    broken[3] = { ...broken[3], toClassId: first[0].id }

    await expect(exchanges.createDirectExchange(direct({ items: broken }))).rejects.toThrow()

    expect(await countRows()).toEqual({ requests: 0, items: 0, participants: 0 })
  })

  it('answers duplicate for the same moves in another order, without writing', async () => {
    await exchanges.createDirectExchange(direct())

    const result = await exchanges.createDirectExchange(direct({ items: [...swap(first)].reverse() }))

    expect(result).toEqual({ kind: 'duplicate', createdByOtherStudent: false })
    expect(await countRows()).toEqual({ requests: 1, items: 2, participants: 2 })
  })

  it('answers duplicate when the other student already proposed the very same swap', async () => {
    await exchanges.createDirectExchange(
      direct({
        creatorId: OTHER_ID,
        targetUserId: CREATOR_ID,
        items: [
          ...swap(first).filter((item) => item.userId === OTHER_ID),
          ...swap(first).filter((item) => item.userId === CREATOR_ID),
        ],
      }),
    )

    const result = await exchanges.createDirectExchange(direct({ replace: true }))

    // `replace` never cancels the other student's request.
    expect(result).toEqual({ kind: 'duplicate', createdByOtherStudent: true })
    expect(await countRows()).toEqual({ requests: 1, items: 2, participants: 2 })
  })

  it('does not treat a different bundle as a duplicate', async () => {
    await exchanges.createDirectExchange(direct())

    const result = await exchanges.createDirectExchange(direct({ items: swap(first, second) }))

    expect(result.kind).toBe('created')
  })

  it('replaces the creator own identical pending exchange, cancelling every row of it', async () => {
    const original = await exchanges.createDirectExchange(direct())
    if (original.kind !== 'created') throw new Error('setup failed')

    const result = await exchanges.createDirectExchange(direct({ replace: true }))

    expect(result.kind).toBe('created')
    const replaced = await exchanges.findById(original.offer.id)
    expect(replaced).toMatchObject({ status: 'CANCELLED', cycle: { status: 'CANCELLED' } })
    expect(
      replaced?.cycle?.items.every(
        (item) => item.status === 'CANCELLED' && item.statusReason === DIRECT_EXCHANGE_REPLACED_REASON,
      ),
    ).toBe(true)
  })

  it('refuses to replace a duplicate that is accepted while the replacement waits for its lock', async () => {
    const original = await exchanges.createDirectExchange(direct())
    if (original.kind !== 'created' || !original.offer.cycle) throw new Error('setup failed')
    const offerId = original.offer.id
    const cycleId = original.offer.cycle.id

    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    let acquired!: (xid: string) => void
    const locked = new Promise<string>((resolve) => {
      acquired = resolve
    })

    // Hold the offer lock a concurrent acceptance takes, then mark the cycle
    // accepted before releasing it. The replacement must re-read the cycle
    // after acquiring the same lock instead of cancelling the accepted swap.
    const acceptance = db.transaction(async (tx) => {
      await tx.orm.public.ExchangeRequest.where({ id: offerId }).forNoKeyUpdate().select('id').first()
      const xidPlan = db.raw.sql`SELECT pg_current_xact_id()::text AS "xid"`.returnsRow({ xid: 'pg/text@1' }).build()
      const [holder] = await tx.query(xidPlan)
      acquired(holder?.xid ?? '')
      await hold
      await tx.orm.public.ExchangeCycle.where({ id: cycleId }).update({ status: 'ACCEPTED' })
    })

    const holderXid = await locked
    const replacing = exchanges.createDirectExchange(direct({ replace: true }))

    // Release only once the replacement is actually blocked on the offer lock;
    // a fixed sleep is not enough under load.
    const deadline = Date.now() + 5_000
    while (!(await replacementWaitsFor(holderXid))) {
      if (Date.now() > deadline) throw new Error('replacement never blocked on the offer lock')
      await Bun.sleep(5)
    }
    release()
    await acceptance

    expect(await replacing).toEqual({ kind: 'duplicate', createdByOtherStudent: false })
    expect(await exchanges.findById(offerId)).toMatchObject({
      status: 'MATCHED',
      cycle: { status: 'ACCEPTED' },
    })
    expect(await countRows()).toEqual({ requests: 1, items: 2, participants: 2 })
  })

  it('lets a cancelled exchange be proposed again', async () => {
    const original = await exchanges.createDirectExchange(direct())
    if (original.kind !== 'created') throw new Error('setup failed')
    await exchanges.cancelOffer({ offerId: original.offer.id, reason: 'test' })

    const result = await exchanges.createDirectExchange(direct())

    expect(result.kind).toBe('created')
  })

  it('serializes two identical concurrent submissions: one is created, the other is a duplicate', async () => {
    const results = await Promise.all([
      exchanges.createDirectExchange(direct()),
      exchanges.createDirectExchange(direct()),
    ])

    expect(results.map((result) => result.kind).sort()).toEqual(['created', 'duplicate'])
    expect(await countRows()).toEqual({ requests: 1, items: 2, participants: 2 })
  })

  it('becomes ACCEPTED only once both students accepted every one of their items', async () => {
    const created = await exchanges.createDirectExchange(direct({ items: swap(first, second) }))
    if (created.kind !== 'created') throw new Error('setup failed')

    const afterCreator = await exchanges.acceptCycle({ offerId: created.offer.id, userId: CREATOR_ID })
    expect(afterCreator).toMatchObject({ kind: 'accepted', cycle: { status: 'PENDING' } })

    const afterBoth = await exchanges.acceptCycle({ offerId: created.offer.id, userId: OTHER_ID })
    expect(afterBoth).toMatchObject({ kind: 'accepted', cycle: { status: 'ACCEPTED' } })
    if (afterBoth.kind !== 'accepted') return
    expect(afterBoth.cycle.items.every((item) => item.status === 'ACCEPTED')).toBe(true)
  })
})
