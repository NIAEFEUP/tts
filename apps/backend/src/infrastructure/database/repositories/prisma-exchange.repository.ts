import { and, or } from '@prisma/orm-postgres/orm-client'
import { Temporal } from 'temporal-polyfill'

import type { UserRole } from '@/core/auth/user'
import type {
  AcceptCycleOutcome,
  AcceptCycleRequest,
  CancelOfferOutcome,
  CancelOfferRequest,
  CreateDirectExchangeOutcome,
  CreateExchangeOfferOutcome,
  ExchangeCycle,
  ExchangeItem,
  ExchangeRepository,
  ExchangeRequest,
  ExchangeRequestFilters,
  ExchangeVerificationCredential,
  ExchangeVerificationTarget,
  MarketplaceOffer,
  MaterialiseCycleOutcome,
  MaterialiseCycleRequest,
  NewDirectExchange,
  NewDirectExchangeItem,
  NewExchangeOffer,
  VerifyExchangeOutcome,
  RevalidateCycleOutcome,
  RevalidateCycleRequest,
  UpdateOfferMessageOutcome,
  UpdateOfferMessageRequest,
  WithdrawClaimOutcome,
  WithdrawClaimRequest,
} from '@/domain/ports/exchange.repository'
import type { Db } from '@/infrastructure/database/prisma'

import { isOccurrenceInAdminScope } from './admin-scope'

type OrmClient = { orm: Db['orm'] }

type InstantLike = { epochMilliseconds: number }

type ExchangeItemRow = {
  userId: string
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  status: ExchangeItem['status']
  acceptedAt: InstantLike | null
  statusReason: string | null
}

type ExchangeCycleRow = {
  id: string
  status: ExchangeCycle['status']
  adminState: ExchangeCycle['adminState']
  origin: ExchangeCycle['origin']
  lastValidatedAt: InstantLike | null
  createdAt: InstantLike
  updatedAt: InstantLike
  items: ExchangeItemRow[]
}

type ExchangeRequestRow = {
  id: string
  creatorId: string
  targetUserId: string | null
  type: ExchangeRequest['type']
  status: ExchangeRequest['status']
  message: string | null
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  createdAt: InstantLike
  updatedAt: InstantLike
  /**
   * Cycles this offer produced. A re-claim can leave an older cancelled one
   * beside a newer live one; the mapper prefers the live cycle.
   */
  cycles: { cycle: ExchangeCycleRow | null }[]
}

/** The item columns every read exposes, shared by offers, cycles and lists. */
export const EXCHANGE_ITEM_COLUMNS = [
  'userId',
  'occurrenceId',
  'occurrenceYear',
  'fromClassId',
  'toClassId',
  'status',
  'acceptedAt',
  'statusReason',
] as const

const toDate = (instant: InstantLike) => new Date(instant.epochMilliseconds)

const toNullableDate = (instant: InstantLike | null) => (instant ? toDate(instant) : null)

function mapItem(row: ExchangeItemRow): ExchangeItem {
  return {
    userId: row.userId,
    occurrenceId: row.occurrenceId,
    occurrenceYear: row.occurrenceYear,
    fromClassId: row.fromClassId,
    toClassId: row.toClassId,
    status: row.status,
    acceptedAt: toNullableDate(row.acceptedAt),
    statusReason: row.statusReason,
  }
}

export function mapExchangeCycle(row: ExchangeCycleRow): ExchangeCycle {
  return {
    id: row.id,
    status: row.status,
    adminState: row.adminState,
    origin: row.origin,
    lastValidatedAt: toNullableDate(row.lastValidatedAt),
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
    items: row.items.map(mapItem),
  }
}

export function mapExchangeRequest(row: ExchangeRequestRow): ExchangeRequest {
  // An offer can cite an older cancelled cycle and a newer live one after a
  // re-claim. Prefer the live cycle so reads show the swap that matters; a
  // reopened OPEN offer has no swap even when it still cites a cancelled cycle.
  // With no live cycle, pick the newest cancelled one so reads are deterministic.
  const cycles = row.cycles.flatMap((source) => (source.cycle === null ? [] : [source.cycle]))
  const liveCycle = cycles.find((candidate) => candidate.status !== 'CANCELLED')
  const cancelled = cycles
    .filter((candidate) => candidate.status === 'CANCELLED')
    .sort(
      (first, second) =>
        second.createdAt.epochMilliseconds - first.createdAt.epochMilliseconds || second.id.localeCompare(first.id),
    )
  const cycle = liveCycle ?? (row.status === 'OPEN' ? null : (cancelled[0] ?? null))

  return {
    id: row.id,
    creatorId: row.creatorId,
    targetUserId: row.targetUserId,
    type: row.type,
    status: row.status,
    message: row.message,
    occurrenceId: row.occurrenceId,
    occurrenceYear: row.occurrenceYear,
    fromClassId: row.fromClassId,
    toClassId: row.toClassId,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
    cycle: cycle ? mapExchangeCycle(cycle) : null,
  }
}

/**
 * Loads one offer with its cycle (when present). Extracted so creation and
 * detail reads hydrate through the same mapper as the list endpoints.
 */
export async function loadOffer(client: OrmClient, id: string): Promise<ExchangeRequest | null> {
  const row = await client.orm.public.ExchangeRequest.where({ id })
    .include('cycles', (sources) =>
      sources.include('cycle', (cycle) => cycle.include('items', (items) => items.select(...EXCHANGE_ITEM_COLUMNS))),
    )
    .first()

  return row ? mapExchangeRequest(row) : null
}

/** Loads one cycle with the items the API exposes. */
export async function loadCycle(client: OrmClient, id: string): Promise<ExchangeCycle | null> {
  const row = await client.orm.public.ExchangeCycle.where({ id })
    .include('items', (items) => items.select(...EXCHANGE_ITEM_COLUMNS))
    .first()

  return row ? mapExchangeCycle(row) : null
}

/**
 * Locks the live cycle after the caller has locked its offer. Email verification
 * takes the cycle lock directly and never needs an offer lock.
 */
export async function lockLiveCycle(client: OrmClient, requestId: string) {
  const sources = await client.orm.public.ExchangeCycleSource.where({ requestId }).select('cycleId').all()
  if (sources.length === 0) return null

  return client.orm.public.ExchangeCycle.where((cycle) =>
    and(cycle.id.in(sources.map((source) => source.cycleId)), cycle.status.neq('CANCELLED')),
  )
    .forNoKeyUpdate()
    .select('id', 'status', 'adminState')
    .first()
}

/** Writes one participant's acceptance under the cycle lock. */
async function acceptParticipantItems(client: OrmClient, cycleId: string, userId: string, now: Temporal.Instant) {
  const accepted = await client.orm.public.ExchangeItem.where({ cycleId, userId, status: 'PENDING' }).updateAndCount({
    status: 'ACCEPTED',
    acceptedAt: now,
  })

  if (accepted === 0) return

  // The participant row mirrors the authoritative acceptance on the items.
  await client.orm.public.ExchangeParticipant.where({ cycleId, userId }).update({ acceptedAt: now })

  const remaining = await client.orm.public.ExchangeItem.where((item) =>
    and(item.cycleId.eq(cycleId), item.status.neq('ACCEPTED')),
  )
    .select('userId')
    .first()
  if (!remaining) await client.orm.public.ExchangeCycle.where({ id: cycleId }).update({ status: 'ACCEPTED' })
}

/** `statusReason` stored on the moves of a direct exchange replaced by an identical one. */
export const DIRECT_EXCHANGE_REPLACED_REASON = 'Replaced by an identical direct exchange'

type DirectMoveKey = Pick<
  NewDirectExchangeItem,
  'userId' | 'occurrenceId' | 'occurrenceYear' | 'fromClassId' | 'toClassId'
>

/** Order-independent identity of a set of moves, so two bundles compare as equal sets. */
const directMovesKey = (moves: readonly DirectMoveKey[]) =>
  moves
    .map((move) => `${move.userId}|${move.occurrenceId}|${move.occurrenceYear}|${move.fromClassId}|${move.toClassId}`)
    .sort()
    .join(';')

/**
 * `creatorId` is a required FK, so the creator row always exists; the include
 * is typed nullable only because it is a to-one branch. A missing row means a
 * broken invariant, so it fails loudly instead of rendering a nameless card.
 */
function requireCreator(row: { id: string; creator: { id: string; name: string } | null }) {
  if (!row.creator) throw new Error(`Exchange request ${row.id} has no creator row`)
  return { id: row.creator.id, name: row.creator.name }
}

function mapMarketplaceOffer(
  row: Omit<MarketplaceOffer, 'createdAt' | 'creator'> & {
    createdAt: InstantLike
    creator: MarketplaceOffer['creator'] | null
  },
): MarketplaceOffer {
  return {
    id: row.id,
    creator: requireCreator(row),
    status: row.status,
    occurrenceId: row.occurrenceId,
    occurrenceYear: row.occurrenceYear,
    fromClassId: row.fromClassId,
    toClassId: row.toClassId,
    createdAt: toDate(row.createdAt),
  }
}

async function loadVerificationTarget(
  client: OrmClient,
  credential: ExchangeVerificationCredential,
): Promise<ExchangeVerificationTarget> {
  const registration = {
    verificationTokenHash: credential.hash,
    userId: credential.userId,
  }
  const recipient = await client.orm.public.ExchangeParticipant.where(registration).select('cycleId').first()
  if (!recipient) return { kind: 'token-not-found' }

  const cycle = await client.orm.public.ExchangeCycle.where({ id: recipient.cycleId }).select('id', 'status').first()
  if (!cycle) return { kind: 'token-not-found' }

  const participant = await client.orm.public.ExchangeParticipant.where({
    ...registration,
    cycleId: cycle.id,
  })
    .select('acceptedAt')
    .first()
  if (!participant) return { kind: 'token-not-found' }
  if (participant.acceptedAt !== null) return { kind: 'token-used' }
  if (cycle.status === 'CANCELLED') return { kind: 'cycle-unavailable' }

  if (Temporal.Now.instant().epochMilliseconds >= credential.expiresAt) {
    const source = await client.orm.public.ExchangeCycleSource.where({ cycleId: cycle.id }).select('requestId').first()
    if (!source) throw new Error(`Exchange cycle ${cycle.id} has no source offer`)
    return { kind: 'token-expired', exchangeId: source.requestId, cycleId: cycle.id }
  }

  const recipientItems = await client.orm.public.ExchangeItem.where({ cycleId: cycle.id, userId: credential.userId })
    .select('status')
    .all()
  if (
    recipientItems.length === 0 ||
    recipientItems.some((item) => item.status === 'INVALID' || item.status === 'CANCELLED')
  ) {
    return { kind: 'cycle-unavailable' }
  }
  if (recipientItems.every((item) => item.status === 'ACCEPTED')) return { kind: 'token-used' }

  const items = await client.orm.public.ExchangeItem.where({ cycleId: cycle.id })
    .select('userId', 'occurrenceId', 'occurrenceYear', 'fromClassId', 'toClassId')
    .all()
  return { kind: 'ok', cycleId: cycle.id, items }
}

export function createExchangeRepository({ db }: { db: Db }): ExchangeRepository {
  return {
    async findForUser(userId, filters: ExchangeRequestFilters) {
      let query = db.orm.public.ExchangeRequest

      if (filters.role === 'sent') query = query.where({ creatorId: userId })
      else if (filters.role === 'received') query = query.where({ targetUserId: userId })
      else query = query.where((request) => or(request.creatorId.eq(userId), request.targetUserId.eq(userId)))

      if (filters.status) query = query.where({ status: filters.status })
      if (filters.type) query = query.where({ type: filters.type })

      const rows = await query
        .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
        .limit(filters.limit + 1)
        .offset((filters.page - 1) * filters.limit)
        .include('cycles', (sources) =>
          sources.include('cycle', (cycle) =>
            cycle.include('items', (items) => items.select(...EXCHANGE_ITEM_COLUMNS)),
          ),
        )
        .all()

      const hasNext = rows.length > filters.limit
      const data = rows.slice(0, filters.limit).map(mapExchangeRequest)

      return {
        current: filters.page,
        hasNext,
        hasPrevious: filters.page > 1,
        data,
      }
    },

    async findMarketplace(filters) {
      let query = db.orm.public.ExchangeRequest.where({ type: 'MARKETPLACE', status: filters.status }).where(
        (request) => request.creatorId.neq(filters.viewerId),
      )

      // Only offers the viewer can take: the creator moves into the viewer's class.
      if (filters.onlyTakeable) {
        query = query.where((request) =>
          request.toClass.some((toClass) => toClass.enrollments.some((e) => e.userId.eq(filters.viewerId))),
        )
      }

      if (filters.occurrenceId !== undefined) query = query.where({ occurrenceId: filters.occurrenceId })
      if (filters.occurrenceIds.length > 0) {
        query = query.where((request) => request.occurrenceId.in(filters.occurrenceIds))
      }

      // classesFilter: an offer of a filtered acronym must leave from a listed
      // class; offers of other acronyms pass. One clause per acronym, AND-ed.
      for (const [acronym, names] of Object.entries(filters.fromClassNames)) {
        query = query.where((request) =>
          or(
            request.occurrence.none((occurrence) => occurrence.courseUnit.some((unit) => unit.acronym.eq(acronym))),
            request.fromClass.some((fromClass) => fromClass.name.in(names)),
          ),
        )
      }

      const rows = await query
        .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
        .limit(filters.limit + 1)
        .offset((filters.page - 1) * filters.limit)
        .include('creator', (creator) => creator.select('id', 'name'))
        .all()

      return {
        current: filters.page,
        hasNext: rows.length > filters.limit,
        hasPrevious: filters.page > 1,
        data: rows.slice(0, filters.limit).map(mapMarketplaceOffer),
      }
    },

    async findRelated({ viewerId, isAdmin, offer, page, limit }) {
      const classIds = [offer.fromClassId, offer.toClassId]
      let query = db.orm.public.ExchangeRequest.where({
        status: 'OPEN',
        occurrenceId: offer.occurrenceId,
        occurrenceYear: offer.occurrenceYear,
      }).where((request) =>
        and(request.id.neq(offer.id), or(request.fromClassId.in(classIds), request.toClassId.in(classIds))),
      )

      if (!isAdmin) {
        query = query.where((request) =>
          or(
            request.creatorId.eq(viewerId),
            request.targetUserId.eq(viewerId),
            and(
              request.type.eq('MARKETPLACE'),
              request.toClass.some((toClass) =>
                toClass.enrollments.some((enrollment) => enrollment.userId.eq(viewerId)),
              ),
            ),
          ),
        )
      }

      const rows = await query
        .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
        .limit(limit + 1)
        .offset((page - 1) * limit)
        .include('creator', (creator) => creator.select('id', 'name'))
        .all()

      return {
        current: page,
        hasNext: rows.length > limit,
        hasPrevious: page > 1,
        data: rows.slice(0, limit).map((row) => ({ ...mapMarketplaceOffer(row), type: row.type })),
      }
    },

    findById(id) {
      return loadOffer(db, id)
    },

    async materialiseCycle(input: MaterialiseCycleRequest): Promise<MaterialiseCycleOutcome> {
      return db.transaction(async (tx): Promise<MaterialiseCycleOutcome> => {
        // Serialize an admin assignment with scope and role changes, which lock
        // the target user row before updating AdminOccurrence.
        let adminRole: UserRole | null = null
        if (input.adminUserId !== undefined) {
          const admin = await tx.orm.public.User.where({ id: input.adminUserId })
            .forNoKeyUpdate()
            .select('role')
            .first()
          if (!admin || (admin.role !== 'ADMIN' && admin.role !== 'SUPERUSER')) return { kind: 'forbidden' }
          adminRole = admin.role
        }

        // Lock the offer for the whole transaction. Two claims racing here are
        // serialized: the loser re-reads a non-OPEN offer (or its live cycle)
        // and leaves without writing anything.
        const offer = await tx.orm.public.ExchangeRequest.where({ id: input.offerId })
          .forNoKeyUpdate()
          .select('id', 'creatorId', 'status', 'occurrenceId', 'occurrenceYear', 'fromClassId', 'toClassId')
          .first()

        if (!offer) return { kind: 'offer-not-found' }

        if (input.adminUserId !== undefined) {
          const inScope = await isOccurrenceInAdminScope(
            tx,
            input.adminUserId,
            offer.occurrenceId,
            offer.occurrenceYear,
            adminRole,
          )
          if (!inScope) return { kind: 'forbidden' }
        }

        // The source link catches the ordinary second claim, and also the
        // inconsistent case where the offer was flipped back to OPEN while a
        // live cycle still cites it; the status check covers an offer that is
        // no longer claimable for any other reason.
        if ((await lockLiveCycle(tx, offer.id)) !== null) return { kind: 'cycle-already-exists' }
        if (offer.status !== 'OPEN') return { kind: 'offer-not-open', status: offer.status }

        // The participant id is caller-supplied (an admin's for URGENT), so it
        // can be stale or mistyped. Rejecting here keeps the client's mistake
        // a declared failure instead of an FK driver error surfacing as a 500.
        const participant = await tx.orm.public.User.where({ id: input.secondParticipantId }).select('id').first()
        if (!participant) return { kind: 'participant-not-found' }

        // The row lock above makes this check-then-flip atomic.
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).update({
          status: 'MATCHED',
          targetUserId: input.secondParticipantId,
        })

        const cycle = await tx.orm.public.ExchangeCycle.select('id').create({
          origin: input.origin,
          status: 'PENDING',
          adminState: 'UNTREATED',
        })

        await tx.orm.public.ExchangeParticipant.createAll([
          { cycleId: cycle.id, userId: offer.creatorId },
          { cycleId: cycle.id, userId: input.secondParticipantId },
        ])

        // The offer holds the creator's move; the second participant takes the
        // offer's destination class and gives up the one the creator wants. Both
        // live in the offer's occurrence, so the pair is a closed permutation.
        await tx.orm.public.ExchangeItem.createAll([
          {
            cycleId: cycle.id,
            userId: offer.creatorId,
            occurrenceId: offer.occurrenceId,
            occurrenceYear: offer.occurrenceYear,
            fromClassId: offer.fromClassId,
            toClassId: offer.toClassId,
          },
          {
            cycleId: cycle.id,
            userId: input.secondParticipantId,
            occurrenceId: offer.occurrenceId,
            occurrenceYear: offer.occurrenceYear,
            fromClassId: offer.toClassId,
            toClassId: offer.fromClassId,
          },
        ])

        await tx.orm.public.ExchangeCycleSource.create({ cycleId: cycle.id, requestId: offer.id })

        // Hydrate before committing: a failed read rolls every row back and the
        // claim can be retried safely.
        const created = await loadCycle(tx, cycle.id)
        if (!created) throw new Error(`Exchange cycle ${cycle.id} not found after creation`)

        return { kind: 'created', cycle: created }
      })
    },

    async cancelOffer(input: CancelOfferRequest): Promise<CancelOfferOutcome> {
      return db.transaction(async (tx): Promise<CancelOfferOutcome> => {
        // Same lock as materialiseCycle and acceptCycle, so a cancel never
        // interleaves with a claim or an accept on the same offer.
        const offer = await tx.orm.public.ExchangeRequest.where({ id: input.offerId })
          .forNoKeyUpdate()
          .select('id', 'status')
          .first()

        if (!offer) return { kind: 'offer-not-found' }
        if (offer.status === 'CANCELLED' || offer.status === 'EXPIRED') {
          return { kind: 'offer-closed', status: offer.status }
        }

        const cycle = await lockLiveCycle(tx, offer.id)
        if (cycle?.status === 'ACCEPTED' || cycle?.adminState === 'TREATED') return { kind: 'cycle-accepted' }

        if (cycle !== null) {
          await tx.orm.public.ExchangeItem.where({ cycleId: cycle.id }).updateAndCount({
            status: 'CANCELLED',
            statusReason: input.reason,
          })
          await tx.orm.public.ExchangeCycle.where({ id: cycle.id }).update({ status: 'CANCELLED' })
        }

        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).update({ status: 'CANCELLED' })

        const cancelled = await loadOffer(tx, offer.id)
        if (!cancelled) throw new Error(`Exchange offer ${offer.id} not found after cancelling it`)

        return { kind: 'cancelled', offer: cancelled }
      })
    },

    async withdrawClaim(input: WithdrawClaimRequest): Promise<WithdrawClaimOutcome> {
      return db.transaction(async (tx): Promise<WithdrawClaimOutcome> => {
        // Same lock as materialiseCycle, so a withdrawal never interleaves
        // with a claim, a cancel or an accept on the same offer.
        const offer = await tx.orm.public.ExchangeRequest.where({ id: input.offerId })
          .forNoKeyUpdate()
          .select('id', 'status')
          .first()
        if (!offer) return { kind: 'offer-not-found' }

        // Only a matched offer goes back to OPEN; a closed one stays closed.
        const cycle = offer.status === 'MATCHED' ? await lockLiveCycle(tx, offer.id) : null

        // The caller authorised against the claim it read before the lock.
        // If that claim was withdrawn or replaced since, this request must not
        // cancel the new one.
        if ((cycle?.id ?? null) !== input.cycleId) return { kind: 'claim-changed' }
        if (cycle === null) return { kind: 'no-live-cycle' }
        if (cycle.status === 'ACCEPTED' || cycle.adminState === 'TREATED') return { kind: 'cycle-accepted' }

        await tx.orm.public.ExchangeItem.where({ cycleId: cycle.id }).updateAndCount({
          status: 'CANCELLED',
          statusReason: input.reason,
        })
        await tx.orm.public.ExchangeCycle.where({ id: cycle.id }).update({ status: 'CANCELLED' })
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).update({ status: 'OPEN', targetUserId: null })

        const reopened = await loadOffer(tx, offer.id)
        if (!reopened) throw new Error(`Exchange offer ${offer.id} not found after withdrawing its claim`)

        return { kind: 'withdrawn', offer: reopened }
      })
    },

    async acceptCycle(input: AcceptCycleRequest): Promise<AcceptCycleOutcome> {
      return db.transaction(async (tx): Promise<AcceptCycleOutcome> => {
        // The offer lock also serializes two participants accepting at once,
        // so the second one always sees the first one's items when it checks
        // whether every item is accepted.
        const offer = await tx.orm.public.ExchangeRequest.where({ id: input.offerId })
          .forNoKeyUpdate()
          .select('id')
          .first()
        if (!offer) return { kind: 'offer-not-found' }

        const live = await lockLiveCycle(tx, offer.id)
        if (!live) return { kind: 'no-live-cycle' }
        if (input.cycleId !== undefined && live.id !== input.cycleId) return { kind: 'claim-changed' }

        const participant = await tx.orm.public.ExchangeParticipant.where({ cycleId: live.id, userId: input.userId })
          .select('userId')
          .first()
        if (!participant) return { kind: 'not-participant' }

        await acceptParticipantItems(tx, live.id, input.userId, Temporal.Now.instant())

        const cycle = await loadCycle(tx, live.id)
        if (!cycle) throw new Error(`Exchange cycle ${live.id} not found after accepting it`)

        return { kind: 'accepted', cycle }
      })
    },

    async resolveVerificationTarget(credential) {
      return loadVerificationTarget(db, credential)
    },

    async verifyCycleParticipant(credential): Promise<VerifyExchangeOutcome> {
      return db.transaction(async (tx): Promise<VerifyExchangeOutcome> => {
        const registration = {
          verificationTokenHash: credential.hash,
          userId: credential.userId,
        }
        const recipient = await tx.orm.public.ExchangeParticipant.where(registration).select('cycleId').first()
        if (!recipient) return { kind: 'token-not-found' }

        const cycle = await tx.orm.public.ExchangeCycle.where({ id: recipient.cycleId })
          .forNoKeyUpdate()
          .select('id', 'status')
          .first()
        if (!cycle) return { kind: 'token-not-found' }

        // A resend can replace this digest while verification waits for the cycle lock.
        const participant = await tx.orm.public.ExchangeParticipant.where({
          ...registration,
          cycleId: cycle.id,
        })
          .select('acceptedAt')
          .first()
        if (!participant) return { kind: 'token-not-found' }
        if (participant.acceptedAt !== null) return { kind: 'token-used' }
        if (cycle.status === 'CANCELLED') return { kind: 'cycle-unavailable' }

        const now = Temporal.Now.instant()
        if (now.epochMilliseconds >= credential.expiresAt) {
          const source = await tx.orm.public.ExchangeCycleSource.where({ cycleId: cycle.id })
            .select('requestId')
            .first()
          if (!source) throw new Error(`Exchange cycle ${cycle.id} has no source offer`)

          return { kind: 'token-expired', exchangeId: source.requestId, cycleId: cycle.id }
        }

        const items = await tx.orm.public.ExchangeItem.where({ cycleId: cycle.id, userId: credential.userId })
          .select('status')
          .all()
        if (items.length === 0 || items.some((item) => item.status === 'INVALID' || item.status === 'CANCELLED')) {
          return { kind: 'cycle-unavailable' }
        }
        if (items.every((item) => item.status === 'ACCEPTED')) return { kind: 'token-used' }

        await acceptParticipantItems(tx, cycle.id, credential.userId, now)
        return { kind: 'verified' }
      })
    },

    async revalidateCycle(input: RevalidateCycleRequest): Promise<RevalidateCycleOutcome> {
      return db.transaction(async (tx): Promise<RevalidateCycleOutcome> => {
        // Same lock as the other offer writes, so an accept or a cancel cannot
        // interleave with the verdict.
        const offer = await tx.orm.public.ExchangeRequest.where({ id: input.offerId })
          .forNoKeyUpdate()
          .select('id')
          .first()
        if (!offer) return { kind: 'offer-not-found' }

        const live = await lockLiveCycle(tx, offer.id)
        if (!live) return { kind: 'no-live-cycle' }

        // The caller authorised against the cycle it read. Re-claiming creates
        // a new cycle, so a mismatch means this verdict belongs to a swap that
        // no longer exists.
        if (live.id !== input.cycleId) return { kind: 'cycle-changed' }
        if (live.status === 'ACCEPTED' || live.adminState === 'TREATED') return { kind: 'cycle-accepted' }

        if (input.invalidItems.length === 0) {
          const now = Temporal.Now.instant()
          await tx.orm.public.ExchangeCycle.where({ id: live.id }).update({ lastValidatedAt: now })

          const cycle = await loadCycle(tx, live.id)
          if (!cycle) throw new Error(`Exchange cycle ${live.id} not found after validating it`)

          return { kind: 'validated', cycle }
        }

        // Cancel every move first, then overwrite the failing ones: an item is
        // either the reason the swap died or collateral of that decision.
        await tx.orm.public.ExchangeItem.where({ cycleId: live.id }).updateAndCount({
          status: 'CANCELLED',
          statusReason: input.cancellationReason,
        })
        for (const item of input.invalidItems) {
          await tx.orm.public.ExchangeItem.where({
            cycleId: live.id,
            userId: item.userId,
            occurrenceId: item.occurrenceId,
            occurrenceYear: item.occurrenceYear,
          }).update({ status: 'INVALID', statusReason: item.reason })
        }

        await tx.orm.public.ExchangeCycle.where({ id: live.id }).update({ status: 'CANCELLED' })
        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).update({ status: 'CANCELLED' })

        const cycle = await loadCycle(tx, live.id)
        if (!cycle) throw new Error(`Exchange cycle ${live.id} not found after invalidating it`)

        return { kind: 'invalidated', cycle }
      })
    },

    async createOffer(input: NewExchangeOffer): Promise<CreateExchangeOfferOutcome> {
      return db.transaction(async (tx): Promise<CreateExchangeOfferOutcome> => {
        // Serialize submissions for the same student, exactly as enrollment
        // requests do, so two concurrent duplicates cannot both pass.
        const user = await tx.orm.public.User.where({ id: input.creatorId }).forNoKeyUpdate().select('id').first()
        if (!user) throw new Error(`User ${input.creatorId} not found`)

        // Both classes must belong to the offer's occurrence. The composite
        // FKs would reject a mismatch too, but as a driver error; answering
        // `invalid-class` keeps the client's mistake a 400.
        const classes = await tx.orm.public.Class.where((classRow) =>
          and(
            classRow.id.in([input.fromClassId, input.toClassId]),
            classRow.occurrenceId.eq(input.occurrenceId),
            classRow.occurrenceYear.eq(input.occurrenceYear),
          ),
        )
          .select('id')
          .all()
        if (new Set(classes.map((classRow) => classRow.id)).size !== 2) return { kind: 'invalid-class' }

        const pending = tx.orm.public.ExchangeRequest.where({
          creatorId: input.creatorId,
          occurrenceId: input.occurrenceId,
          occurrenceYear: input.occurrenceYear,
          fromClassId: input.fromClassId,
          toClassId: input.toClassId,
          status: 'OPEN',
        })

        if (input.replace) await pending.updateAndCount({ status: 'CANCELLED' })
        else if ((await pending.select('id').first()) !== null) return { kind: 'duplicate' }

        const created = await tx.orm.public.ExchangeRequest.select('id').create({
          creatorId: input.creatorId,
          type: input.type,
          status: 'OPEN',
          message: input.message,
          occurrenceId: input.occurrenceId,
          occurrenceYear: input.occurrenceYear,
          fromClassId: input.fromClassId,
          toClassId: input.toClassId,
        })

        // Hydrate before committing: a failed read rolls the offer back and
        // the student can retry safely.
        const offer = await loadOffer(tx, created.id)
        if (!offer) throw new Error(`Exchange offer ${created.id} not found after creation`)

        return { kind: 'created', offer }
      })
    },

    async createDirectExchange(input: NewDirectExchange): Promise<CreateDirectExchangeOutcome> {
      return db.transaction(async (tx): Promise<CreateDirectExchangeOutcome> => {
        // Lock both students, always in the same order so two mirrored
        // submissions cannot deadlock, and so neither an identical retry nor
        // the other student's identical request can slip past the duplicate
        // check below.
        for (const userId of [input.creatorId, input.targetUserId].sort()) {
          const user = await tx.orm.public.User.where({ id: userId }).forNoKeyUpdate().select('id').first()
          if (!user) throw new Error(`User ${userId} not found`)
        }

        // Pending direct cycles that involve the creator and carry exactly the
        // same moves, whoever created them.
        const key = directMovesKey(input.items)
        const participations = await tx.orm.public.ExchangeParticipant.where({ userId: input.creatorId })
          .include('cycle', (cycle) =>
            cycle
              .select('id', 'status', 'origin')
              .include('items', (items) =>
                items.select('userId', 'occurrenceId', 'occurrenceYear', 'fromClassId', 'toClassId'),
              )
              .include('sources', (sources) =>
                sources.include('request', (request) => request.select('id', 'creatorId')),
              ),
          )
          .all()
        const duplicates = participations.flatMap(({ cycle }) =>
          cycle !== null &&
          cycle.origin === 'DIRECT' &&
          cycle.status === 'PENDING' &&
          directMovesKey(cycle.items) === key
            ? [cycle]
            : [],
        )

        if (duplicates.length > 0) {
          // `replace` only reaches the creator's own requests: the other
          // student's identical request is theirs to cancel.
          const requestsById = new Map(
            duplicates
              .flatMap((cycle) => cycle.sources.flatMap((source) => (source.request === null ? [] : [source.request])))
              .map((request) => [request.id, request]),
          )
          const requests = [...requestsById.values()]
          const ownsAll = requests.every((request) => request.creatorId === input.creatorId)
          if (!input.replace || !ownsAll) {
            return { kind: 'duplicate', createdByOtherStudent: !ownsAll }
          }

          // Lock the duplicate offers first, in the same order as accept,
          // cancel, withdraw and revalidate: request row, then cycle. Locking
          // the request rows in sorted order also keeps a replacement racing
          // another replacement from deadlocking.
          for (const requestId of [...requestsById.keys()].sort()) {
            const locked = await tx.orm.public.ExchangeRequest.where({ id: requestId })
              .forNoKeyUpdate()
              .select('id')
              .first()
            if (!locked) return { kind: 'duplicate', createdByOtherStudent: false }
          }

          // Re-read every duplicate cycle under those locks: an acceptance
          // that committed while this request waited can no longer be replaced.
          const cycles = [...duplicates].sort((first, second) => first.id.localeCompare(second.id))
          const lockedCycles: Array<{ id: string; status: string }> = []
          for (const cycle of cycles) {
            const locked = await tx.orm.public.ExchangeCycle.where({ id: cycle.id })
              .forNoKeyUpdate()
              .select('id', 'status', 'adminState')
              .first()
            if (!locked || locked.status !== 'PENDING' || locked.adminState === 'TREATED') {
              return { kind: 'duplicate', createdByOtherStudent: false }
            }
            lockedCycles.push(locked)
          }

          for (const cycle of lockedCycles) {
            await tx.orm.public.ExchangeItem.where({ cycleId: cycle.id }).updateAndCount({
              status: 'CANCELLED',
              statusReason: DIRECT_EXCHANGE_REPLACED_REASON,
            })
            await tx.orm.public.ExchangeCycle.where({ id: cycle.id }).update({ status: 'CANCELLED' })
          }
          for (const request of requests) {
            await tx.orm.public.ExchangeRequest.where({ id: request.id }).update({ status: 'CANCELLED' })
          }
        }

        // The offer carries the creator's first move flat, as every offer
        // does; the whole bundle lives on the cycle's items.
        const [first] = input.items
        if (!first || first.userId !== input.creatorId) {
          throw new Error('A direct exchange must start with one of the creator moves')
        }

        const request = await tx.orm.public.ExchangeRequest.select('id').create({
          creatorId: input.creatorId,
          targetUserId: input.targetUserId,
          type: 'DIRECT',
          // The cycle exists from the start, so the offer is never OPEN.
          status: 'MATCHED',
          message: null,
          occurrenceId: first.occurrenceId,
          occurrenceYear: first.occurrenceYear,
          fromClassId: first.fromClassId,
          toClassId: first.toClassId,
        })

        const cycle = await tx.orm.public.ExchangeCycle.select('id').create({
          origin: 'DIRECT',
          status: 'PENDING',
          adminState: 'UNTREATED',
        })

        await tx.orm.public.ExchangeParticipant.createAll([
          { cycleId: cycle.id, userId: input.creatorId },
          { cycleId: cycle.id, userId: input.targetUserId },
        ])

        await tx.orm.public.ExchangeItem.createAll(
          input.items.map((item) => ({
            cycleId: cycle.id,
            userId: item.userId,
            occurrenceId: item.occurrenceId,
            occurrenceYear: item.occurrenceYear,
            fromClassId: item.fromClassId,
            toClassId: item.toClassId,
          })),
        )

        await tx.orm.public.ExchangeCycleSource.create({ cycleId: cycle.id, requestId: request.id })

        // Hydrate before committing: a failed read rolls every row back and
        // the student can retry safely.
        const offer = await loadOffer(tx, request.id)
        if (!offer) throw new Error(`Exchange offer ${request.id} not found after creation`)

        return { kind: 'created', offer }
      })
    },

    async updateMessage(input: UpdateOfferMessageRequest): Promise<UpdateOfferMessageOutcome> {
      return db.transaction(async (tx): Promise<UpdateOfferMessageOutcome> => {
        // Same lock as the other offer writes, so an edit is ordered against a
        // claim, a cancel or an accept on the same offer.
        const offer = await tx.orm.public.ExchangeRequest.where({ id: input.offerId })
          .forNoKeyUpdate()
          .select('id', 'type', 'status')
          .first()
        if (!offer) return { kind: 'offer-not-found' }

        // Only an URGENT offer carries a justification, and only while it is
        // still open: a matched offer waits for approval and a closed one is
        // frozen.
        if (offer.type !== 'URGENT') return { kind: 'not-urgent', type: offer.type }
        if (offer.status !== 'OPEN') return { kind: 'offer-not-open', status: offer.status }

        await tx.orm.public.ExchangeRequest.where({ id: offer.id }).update({ message: input.message })

        const updated = await loadOffer(tx, offer.id)
        if (!updated) throw new Error(`Exchange offer ${offer.id} not found after updating its message`)

        return { kind: 'updated', offer: updated }
      })
    },
  }
}
