import { t } from 'elysia'

import {
  adminCycleOriginSchema,
  adminCycleStatusSchema,
  adminExchangeStateSchema,
  adminExchangeStatusSchema,
  adminExchangeTypeSchema,
} from '@/interface/validators/admin-exchange.validator'

const createdAt = t.String({ format: 'date-time' })
const nullableCreatedAt = t.Union([createdAt, t.Null()])

export const adminExchangeCycleSummarySchema = t.Object({
  id: t.String(),
  status: adminCycleStatusSchema,
  adminState: adminExchangeStateSchema,
  origin: adminCycleOriginSchema,
  itemCount: t.Integer(),
  acceptedItemCount: t.Integer(),
  invalidItemCount: t.Integer(),
  lastValidatedAt: nullableCreatedAt,
  createdAt,
  updatedAt: createdAt,
})

export const adminExchangeListItemSchema = t.Object({
  id: t.String(),
  creatorId: t.String(),
  creatorName: t.String(),
  targetUserId: t.Union([t.String(), t.Null()]),
  type: adminExchangeTypeSchema,
  status: adminExchangeStatusSchema,
  message: t.Union([t.String(), t.Null()]),
  occurrenceId: t.Number(),
  occurrenceYear: t.Number(),
  fromClassId: t.Number(),
  toClassId: t.Number(),
  createdAt,
  updatedAt: createdAt,
  cycle: t.Union([adminExchangeCycleSummarySchema, t.Null()]),
})

export const adminExchangePageSchema = t.Object({
  requests: t.Array(adminExchangeListItemSchema),
  page: t.Integer(),
  pageSize: t.Integer(),
  total: t.Integer(),
  totalPages: t.Integer(),
})

export const adminExchangeStatisticsSchema = t.Object({
  total: t.Integer(),
  pending: t.Integer(),
  byType: t.Object({
    DIRECT: t.Integer(),
    MARKETPLACE: t.Integer(),
    URGENT: t.Integer(),
  }),
  byAdminState: t.Object({
    UNTREATED: t.Integer(),
    TREATED: t.Integer(),
    REJECTED: t.Integer(),
    AWAITING_INFORMATION: t.Integer(),
  }),
})

export const adminMarketplaceItemSchema = t.Object({
  id: t.String(),
  creatorId: t.String(),
  creatorName: t.String(),
  targetUserId: t.Union([t.String(), t.Null()]),
  status: adminExchangeStatusSchema,
  adminState: t.Union([adminExchangeStateSchema, t.Null()]),
  occurrenceId: t.Number(),
  occurrenceYear: t.Number(),
  fromClassId: t.Number(),
  toClassId: t.Number(),
  createdAt,
})

export const adminMarketplacePageSchema = t.Object({
  offers: t.Array(adminMarketplaceItemSchema),
  page: t.Integer(),
  pageSize: t.Integer(),
  total: t.Integer(),
  totalPages: t.Integer(),
})
