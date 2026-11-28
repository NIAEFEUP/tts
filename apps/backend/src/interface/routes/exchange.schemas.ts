import { t, type TSchema } from 'elysia'

import type { ExchangeOfferStatus, ExchangeType, Page } from '@/domain/ports/exchange.repository'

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
