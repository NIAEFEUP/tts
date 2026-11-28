export type ExchangeRole = 'sent' | 'received' | 'all'
export type ExchangeType = 'DIRECT' | 'MARKETPLACE' | 'URGENT'
export type ExchangeOfferStatus = 'OPEN' | 'MATCHED' | 'CANCELLED' | 'EXPIRED'
export type ExchangeCycleStatus = 'PENDING' | 'ACCEPTED' | 'CANCELLED'
export type ExchangeCycleOrigin = 'DIRECT' | 'MARKETPLACE' | 'URGENT' | 'AUTO_MATCH'
export type ExchangeItemStatus = 'PENDING' | 'ACCEPTED' | 'CANCELLED' | 'INVALID'
export type AdminValidationState = 'UNTREATED' | 'TREATED' | 'REJECTED' | 'AWAITING_INFORMATION'

export type ExchangeRequestFilters = {
  role: ExchangeRole
  status?: ExchangeOfferStatus
  type?: ExchangeType
  page: number
  limit: number
}

/**
 * One participant's move inside the approved swap. Only an offer that has been
 * claimed or assigned has a cycle, so these rows exist only for `MATCHED`
 * offers (and for cancelled or expired cycles that used to be matched).
 */
export type ExchangeItem = {
  userId: string
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  status: ExchangeItemStatus
  acceptedAt: Date | null
}

/** The approved swap an offer produced, with the admin decision on the cycle. */
export type ExchangeCycle = {
  id: string
  status: ExchangeCycleStatus
  adminState: AdminValidationState
  origin: ExchangeCycleOrigin
  createdAt: Date
  updatedAt: Date
  items: ExchangeItem[]
}

/**
 * An exchange offer: exactly one proposed move. `cycle` is `null` while the
 * offer is unclaimed, which is why an `OPEN` offer carries no items.
 */
export type ExchangeRequest = {
  id: string
  creatorId: string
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
  cycle: ExchangeCycle | null
}

export type Page<T> = {
  current: number
  hasNext: boolean
  hasPrevious: boolean
  data: T[]
}

export type ExchangeRequestPage = Page<ExchangeRequest>

/**
 * Filters for browsing the marketplace. The viewer's own offers are always
 * left out, as in the legacy marketplace.
 */
export type MarketplaceFilters = {
  /**
   * Always applied: the viewer's own offers are left out, and an offer is kept
   * only when the viewer is enrolled in its `toClass`, the one offer they can take.
   */
  viewerId: string
  status: ExchangeOfferStatus
  /** Keep offers of this occurrence id only. */
  occurrenceId?: number
  /** Keep offers whose occurrence id is in the list; empty keeps all (`courseUnitNameFilter`). */
  occurrenceIds: number[]
  /**
   * Course-unit acronym → the class names an offer may leave from. An offer of
   * a listed acronym is kept only when its `fromClass` name is in the list;
   * offers of other acronyms are unaffected. Empty keeps all (`classesFilter`).
   */
  fromClassNames: Record<string, string[]>
  page: number
  limit: number
}

/** A marketplace offer, with the creator's name for the card. */
export type MarketplaceOffer = {
  id: string
  creator: { id: string; name: string }
  status: ExchangeOfferStatus
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  createdAt: Date
}

export type ExchangeRepository = {
  findForUser(userId: string, filters: ExchangeRequestFilters): Promise<ExchangeRequestPage>
  /** Marketplace offers matching `filters`, newest first. */
  findMarketplace(filters: MarketplaceFilters): Promise<Page<MarketplaceOffer>>
}
