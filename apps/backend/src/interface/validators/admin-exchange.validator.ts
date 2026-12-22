import { t, type TSchema } from 'elysia'

import type {
  AdminValidationState,
  ExchangeCycleOrigin,
  ExchangeCycleStatus,
  ExchangeOfferStatus,
  ExchangeType,
} from '@/domain/ports/exchange.repository'
import { HttpError } from '@/interface/errors/errors'

// Admin exchange queries and bodies. The state/type/status literals mirror the
// domain unions so adding a value without a wire representation is a type error.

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

const ADMIN_STATE = {
  UNTREATED: t.Literal('UNTREATED'),
  TREATED: t.Literal('TREATED'),
  REJECTED: t.Literal('REJECTED'),
  AWAITING_INFORMATION: t.Literal('AWAITING_INFORMATION'),
} satisfies Record<AdminValidationState, TSchema>

export const CYCLE_STATUS = {
  PENDING: t.Literal('PENDING'),
  ACCEPTED: t.Literal('ACCEPTED'),
  CANCELLED: t.Literal('CANCELLED'),
} satisfies Record<ExchangeCycleStatus, TSchema>

export const CYCLE_ORIGIN = {
  DIRECT: t.Literal('DIRECT'),
  MARKETPLACE: t.Literal('MARKETPLACE'),
  URGENT: t.Literal('URGENT'),
  AUTO_MATCH: t.Literal('AUTO_MATCH'),
} satisfies Record<ExchangeCycleOrigin, TSchema>

export const adminExchangeTypeSchema = t.Union([TYPE.DIRECT, TYPE.MARKETPLACE, TYPE.URGENT])

export const adminExchangeStatusSchema = t.Union([
  OFFER_STATUS.OPEN,
  OFFER_STATUS.MATCHED,
  OFFER_STATUS.CANCELLED,
  OFFER_STATUS.EXPIRED,
])

export const adminExchangeStateSchema = t.Union([
  ADMIN_STATE.UNTREATED,
  ADMIN_STATE.TREATED,
  ADMIN_STATE.REJECTED,
  ADMIN_STATE.AWAITING_INFORMATION,
])

export const adminCycleStatusSchema = t.Union([CYCLE_STATUS.PENDING, CYCLE_STATUS.ACCEPTED, CYCLE_STATUS.CANCELLED])

export const adminCycleOriginSchema = t.Union([
  CYCLE_ORIGIN.DIRECT,
  CYCLE_ORIGIN.MARKETPLACE,
  CYCLE_ORIGIN.URGENT,
  CYCLE_ORIGIN.AUTO_MATCH,
])

const ADMIN_STATES: readonly AdminValidationState[] = ['UNTREATED', 'TREATED', 'REJECTED', 'AWAITING_INFORMATION']

function isAdminState(value: string): value is AdminValidationState {
  return (ADMIN_STATES as readonly string[]).includes(value)
}

/**
 * Parses the comma-separated `activeStates` query value. Case does not matter,
 * matching the enrollment-request admin API. Unknown values answer 400 instead
 * of silently matching nothing.
 */
export function parseAdminExchangeStates(raw: string | undefined): AdminValidationState[] | undefined {
  if (raw === undefined) return undefined

  const values = raw
    .split(',')
    .map((value) => value.trim().toUpperCase())
    .filter((value) => value.length > 0)
  if (values.length === 0) return undefined

  const invalid = values.filter((value) => !isAdminState(value))
  if (invalid.length > 0) {
    throw new HttpError(
      'invalid-active-states',
      `Invalid activeStates: ${invalid.join(', ')}. Allowed: ${ADMIN_STATES.join(', ')}`,
      400,
    )
  }

  return values as AdminValidationState[]
}

const paginationQuery = {
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  page_size: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 20 })),
}

const scopeQuery = {
  activeCourse: t.Optional(t.Integer()),
  activeCurricularYear: t.Optional(t.Integer()),
  activeStates: t.Optional(t.String()),
}

export const adminExchangeListQuerySchema = t.Object({
  ...paginationQuery,
  ...scopeQuery,
  type: t.Optional(adminExchangeTypeSchema),
  status: t.Optional(adminExchangeStatusSchema),
  adminState: t.Optional(adminExchangeStateSchema),
})

export const adminMarketplaceQuerySchema = t.Object({
  ...paginationQuery,
  ...scopeQuery,
  status: t.Optional(adminExchangeStatusSchema),
})

export const adminExchangeParamsSchema = t.Object({
  id: t.String({ minLength: 1 }),
})

/** The cycle the admin reviewed; a replacement cycle answers `claim-changed`. */
export const adminExchangeDecisionQuerySchema = t.Object({
  cycleId: t.String({ minLength: 1 }),
})

/** The student an urgent offer is assigned to. */
export const assignUrgentExchangeBodySchema = t.Object({
  studentId: t.String({ minLength: 1 }),
})
