import { t, type TSchema } from 'elysia'

import type { ExchangeConflict } from '@/application/use-cases/exchange/revalidate-cycle'
import type { ExchangeCycle, ExchangeOfferStatus, ExchangeType, Page } from '@/domain/ports/exchange.repository'
import { MAX_INT4, MIN_INT4 } from '@/interface/validators/occurrence-ids.validator'

import { slotSchema } from './users/schemas'

// Wire schemas shared by `/v1/exchanges` and `/v1/users/me/exchanges`. The
// unions are declared with `satisfies Record<..., TSchema>` so a value added to
// the domain without a matching wire schema becomes a compile error.

const TYPE = {
  DIRECT: t.Literal('DIRECT'),
  MARKETPLACE: t.Literal('MARKETPLACE'),
  URGENT: t.Literal('URGENT'),
} satisfies Record<ExchangeType, TSchema>

const OFFER_STATUS = {
  OPEN: t.Literal('OPEN'),
  MATCHED: t.Literal('MATCHED'),
  CANCELLED: t.Literal('CANCELLED'),
  EXPIRED: t.Literal('EXPIRED'),
} satisfies Record<ExchangeOfferStatus, TSchema>

export const exchangeTypeSchema = t.Union([TYPE.DIRECT, TYPE.MARKETPLACE, TYPE.URGENT])

export const marketplaceTypeSchema = TYPE.MARKETPLACE

/** The offer lifecycle (#966), not the legacy PENDING/ACCEPTED request status. */
export const offerStatusSchema = t.Union([
  OFFER_STATUS.OPEN,
  OFFER_STATUS.MATCHED,
  OFFER_STATUS.CANCELLED,
  OFFER_STATUS.EXPIRED,
])

export const pageQuerySchema = {
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  limit: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 10 })),
}

/** The move a marketplace or urgent offer proposes, as `POST /exchanges` receives it. */
const exchangeMoveSchema = t.Object({
  // Optional for symmetry with direct exchanges; when present it must be the
  // session user, which the use case checks.
  userId: t.Optional(t.String({ minLength: 1 })),
  occurrenceId: t.Integer({ minimum: MIN_INT4, maximum: MAX_INT4 }),
  occurrenceYear: t.Integer({ minimum: MIN_INT4, maximum: MAX_INT4 }),
  fromClassId: t.Integer({ minimum: MIN_INT4, maximum: MAX_INT4 }),
  toClassId: t.Integer({ minimum: MIN_INT4, maximum: MAX_INT4 }),
})

/**
 * Most moves a direct exchange may carry: two students over every course unit
 * a semester plausibly holds. It only bounds the validation work per request.
 */
export const MAX_DIRECT_EXCHANGE_ITEMS = 32

/**
 * Body of `POST /exchanges`. `MARKETPLACE` and `URGENT` carry exactly one move
 * and flatten it onto the offer. `DIRECT` carries every move of the swap — one
 * per participant per course unit — and a move without `userId` belongs to
 * the session user.
 */
export const createExchangeBodySchema = t.Union([
  t.Object({
    type: t.Literal('MARKETPLACE'),
    message: t.Optional(t.Null()),
    items: t.Array(exchangeMoveSchema, { minItems: 1, maxItems: 1 }),
  }),
  t.Object({
    type: t.Literal('URGENT'),
    message: t.String({ minLength: 1, maxLength: 2048 }),
    items: t.Array(exchangeMoveSchema, { minItems: 1, maxItems: 1 }),
  }),
  t.Object({
    type: t.Literal('DIRECT'),
    message: t.Optional(t.Null()),
    items: t.Array(exchangeMoveSchema, { minItems: 2, maxItems: MAX_DIRECT_EXCHANGE_ITEMS }),
  }),
])

/**
 * Body of `PUT /exchanges/:id/message`. The justification of an `URGENT`
 * offer is editable but never clearable, and it keeps the legacy 2048-character
 * limit that creation applies.
 */
export const updateExchangeMessageBodySchema = t.Object({
  message: t.String({ minLength: 1, maxLength: 2048 }),
})

/** The flat offer returned by creation and detail reads: no items, no adminState. */
export const exchangeOfferSchema = t.Object({
  id: t.String(),
  type: exchangeTypeSchema,
  status: offerStatusSchema,
  message: t.Union([t.String(), t.Null()]),
  occurrenceId: t.Number(),
  occurrenceYear: t.Number(),
  fromClassId: t.Number(),
  toClassId: t.Number(),
  // ISO string, not t.Date(): JSON carries strings and t.Date() would make
  // Eden type it as a Date.
  createdAt: t.String({ format: 'date-time' }),
})

/** The `{ page, data }` envelope of the exchange list endpoints. */
export const pageSchema = <T extends TSchema>(item: T) =>
  t.Object({
    page: t.Object({
      current: t.Number(),
      has_next: t.Boolean(),
      has_previous: t.Boolean(),
    }),
    data: t.Array(item),
  })

export const toPageResponse = <T, R>(page: Page<T>, serialize: (item: T) => R) => ({
  page: { current: page.current, has_next: page.hasNext, has_previous: page.hasPrevious },
  data: page.data.map(serialize),
})

export const exchangeItemSchema = t.Object({
  userId: t.String(),
  occurrenceId: t.Number(),
  occurrenceYear: t.Number(),
  fromClassId: t.Number(),
  toClassId: t.Number(),
  status: t.Union([t.Literal('PENDING'), t.Literal('ACCEPTED'), t.Literal('CANCELLED'), t.Literal('INVALID')]),
  acceptedAt: t.Union([t.String({ format: 'date-time' }), t.Null()]),
  statusReason: t.Union([t.String(), t.Null()]),
})

/** A materialised swap: returned by the claim and accept routes and nested in an offer by `/users/me/exchanges`. */
export const exchangeCycleSchema = t.Object({
  id: t.String(),
  status: t.Union([t.Literal('PENDING'), t.Literal('ACCEPTED'), t.Literal('CANCELLED')]),
  adminState: t.Union([
    t.Literal('UNTREATED'),
    t.Literal('TREATED'),
    t.Literal('REJECTED'),
    t.Literal('AWAITING_INFORMATION'),
  ]),
  origin: t.Union([t.Literal('DIRECT'), t.Literal('MARKETPLACE'), t.Literal('URGENT'), t.Literal('AUTO_MATCH')]),
  // ISO strings, not t.Date(): JSON carries strings and t.Date() would make
  // Eden type them as Date objects.
  lastValidatedAt: t.Union([t.String({ format: 'date-time' }), t.Null()]),
  createdAt: t.String({ format: 'date-time' }),
  updatedAt: t.String({ format: 'date-time' }),
  items: t.Array(exchangeItemSchema),
})

/**
 * A direct exchange as `POST /exchanges` answers it: the flat offer, the other
 * student, and the cycle with every move of the bundle.
 */
export const directExchangeSchema = t.Object({
  ...exchangeOfferSchema.properties,
  targetUserId: t.String(),
  cycle: exchangeCycleSchema,
})

export function serializeCycle(cycle: ExchangeCycle) {
  return {
    ...cycle,
    lastValidatedAt: cycle.lastValidatedAt?.toISOString() ?? null,
    createdAt: cycle.createdAt.toISOString(),
    updatedAt: cycle.updatedAt.toISOString(),
    items: cycle.items.map((item) => ({
      ...item,
      acceptedAt: item.acceptedAt?.toISOString() ?? null,
    })),
  }
}

/**
 * One timetable clash the swap would create. `taken` is the lesson the move
 * brings in and `held` the lesson already in the student's timetable; the
 * `held*` fields name that other course unit and class. Both slots use the
 * `GET /occurrences/:id/slots` shape. Conflicts are informational: they never
 * change `valid`.
 */
export const exchangeConflictSchema = t.Object({
  userId: t.String(),
  taken: slotSchema,
  held: slotSchema,
  heldOccurrenceId: t.Number(),
  heldOccurrenceYear: t.Number(),
  heldClassId: t.Number(),
  heldClassName: t.String(),
})

/**
 * Verdict of `POST /exchanges/:id/revalidate`: the cycle the check ran on plus
 * whether it survived. `cycle` is never `null` on a `200` — a missing or already
 * cancelled swap answers `409 no-pending-cycle` instead.
 */
export const exchangeRevalidationSchema = t.Object({
  valid: t.Boolean(),
  conflicts: t.Array(exchangeConflictSchema),
  cycle: exchangeCycleSchema,
})

export function serializeConflict(conflict: ExchangeConflict) {
  const { occurrenceId, occurrenceYear, classId, className, ...held } = conflict.held

  return {
    userId: conflict.userId,
    taken: conflict.taken,
    held,
    heldOccurrenceId: occurrenceId,
    heldOccurrenceYear: occurrenceYear,
    heldClassId: classId,
    heldClassName: className,
  }
}
