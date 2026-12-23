import type {
  AdminValidationState,
  ExchangeCycle,
  ExchangeCycleOrigin,
  ExchangeCycleStatus,
  ExchangeItem,
  ExchangeOfferStatus,
  ExchangeType,
  RevalidatedInvalidItem,
} from './exchange.repository'

// The admin reads offers, but decides cycles: `adminState` lives on
// `ExchangeCycle`, so an unclaimed offer has no admin state at all. Scope comes
// only from `AdminOccurrence`/`AdminCourse` rows, matching #872 and the admin
// enrollment-request port.

export type AdminExchangeFilters = {
  page: number
  pageSize: number
  type?: ExchangeType
  status?: ExchangeOfferStatus
  adminState?: AdminValidationState
  activeCourse?: number
  activeCurricularYear?: number
  activeStates?: AdminValidationState[]
}

/** The cycle an admin decides on, flattened to what the list and cards render. */
export type AdminExchangeCycleSummary = {
  id: string
  status: ExchangeCycleStatus
  adminState: AdminValidationState
  origin: ExchangeCycleOrigin
  itemCount: number
  acceptedItemCount: number
  invalidItemCount: number
  lastValidatedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export type AdminExchangeListItem = {
  id: string
  creatorId: string
  creatorName: string
  targetUserId: string | null
  type: ExchangeType
  status: ExchangeOfferStatus
  message: string | null
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  createdAt: Date
  updatedAt: Date
  cycle: AdminExchangeCycleSummary | null
}

export type AdminExchangePage = {
  requests: AdminExchangeListItem[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export type AdminExchangeStatistics = {
  total: number
  pending: number
  byType: Record<ExchangeType, number>
  byAdminState: Record<AdminValidationState, number>
}

export type AdminMarketplaceFilters = {
  page: number
  pageSize: number
  status?: ExchangeOfferStatus
  activeCourse?: number
  activeCurricularYear?: number
  activeStates?: AdminValidationState[]
}

export type AdminMarketplaceItem = {
  id: string
  creatorId: string
  creatorName: string
  targetUserId: string | null
  status: ExchangeOfferStatus
  adminState: AdminValidationState | null
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  createdAt: Date
}

export type AdminMarketplacePage = {
  offers: AdminMarketplaceItem[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

/**
 * Every admin decision returns the cycle it touched, since that is where the
 * decision is recorded. Invalid approvals name the moves that failed; nothing
 * was written in that case. `cycle-changed` means a concurrent claim replaced
 * the cycle the admin authorised against.
 */
export type AdminExchangeDecision =
  | { kind: 'ok'; cycle: ExchangeCycle }
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  /** The cycle's admin state is final, so it cannot be decided again. */
  | { kind: 'not-decidable' }
  | { kind: 'no-pending-cycle' }
  | { kind: 'cycle-changed'; cycleId: string }
  | { kind: 'invalid-items'; items: RevalidatedInvalidItem[] }

/** One move of the cycle an admin is about to decide. */
export type AdminExchangeDecisionMove = Pick<
  ExchangeItem,
  'userId' | 'occurrenceId' | 'occurrenceYear' | 'fromClassId' | 'toClassId'
>

/**
 * The scoped, decidable cycle an admin decision would touch, with its moves.
 * Used to verify fresh enrollments before the approval transaction writes.
 */
export type AdminExchangeDecisionTarget =
  | { kind: 'ok'; cycleId: string; items: AdminExchangeDecisionMove[] }
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'no-pending-cycle' }
  | { kind: 'not-decidable' }

/**
 * Assignment is checked before the shared materialisation use case is called:
 * scope first, then the offer's type and assignability. The use case repeats
 * the state checks under the write lock for the concurrent-assign race.
 */
export type AdminUrgentAssignmentTarget =
  | { kind: 'ok' }
  | { kind: 'not-found' }
  | { kind: 'forbidden' }
  | { kind: 'not-urgent'; offerType: ExchangeType }
  | { kind: 'already-materialised' }
  | { kind: 'not-open'; status: Exclude<ExchangeOfferStatus, 'OPEN'> }

export type AdminUrgentAssignmentFailure = Exclude<AdminUrgentAssignmentTarget, { kind: 'ok' }>

export type AdminExchangeRepository = {
  findForAdmin(adminUserId: string, filters: AdminExchangeFilters): Promise<AdminExchangePage>
  getStatisticsForAdmin(adminUserId: string): Promise<AdminExchangeStatistics>
  findMarketplaceForAdmin(adminUserId: string, filters: AdminMarketplaceFilters): Promise<AdminMarketplacePage>
  /**
   * Validates scope and decidability and returns the live cycle's moves, so
   * the caller can verify fresh Sigarra enrollments before approving.
   */
  resolveDecisionTarget(adminUserId: string, offerId: string): Promise<AdminExchangeDecisionTarget>
  acceptForAdmin(adminUserId: string, offerId: string, expectedCycleId?: string): Promise<AdminExchangeDecision>
  rejectForAdmin(adminUserId: string, offerId: string, expectedCycleId?: string): Promise<AdminExchangeDecision>
  markAwaitingInformationForAdmin(
    adminUserId: string,
    offerId: string,
    expectedCycleId?: string,
  ): Promise<AdminExchangeDecision>
  resolveUrgentAssignmentTarget(adminUserId: string, offerId: string): Promise<AdminUrgentAssignmentTarget>
}
