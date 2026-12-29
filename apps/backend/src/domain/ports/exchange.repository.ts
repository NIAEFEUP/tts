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
  /**
   * Why the move left `PENDING`/`ACCEPTED` — cancelled by whom, or the reason a
   * revalidation found it invalid. `null` while the item is still live.
   */
  statusReason: string | null
}

/** The approved swap an offer produced, with the admin decision on the cycle. */
export type ExchangeCycle = {
  id: string
  status: ExchangeCycleStatus
  adminState: AdminValidationState
  origin: ExchangeCycleOrigin
  /**
   * Instant of the last successful revalidation. `null` until the swap passes
   * one; an invalid revalidation keeps the previous value instead of clearing
   * it.
   */
  lastValidatedAt: Date | null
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
  /** The viewer's own offers are always left out. */
  viewerId: string
  /** Keep an offer only when the viewer is enrolled in its `toClass`, i.e. they can take it. */
  onlyTakeable: boolean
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

export type RelatedOffer = MarketplaceOffer & {
  type: ExchangeType
}

export type RelatedOfferFilters = {
  viewerId: string
  isAdmin: boolean
  offer: Pick<ExchangeRequest, 'id' | 'occurrenceId' | 'occurrenceYear' | 'fromClassId' | 'toClassId'>
  page: number
  limit: number
}

/** A marketplace or urgent offer to create: one move, stored flat on the offer. */
export type NewExchangeOffer = {
  creatorId: string
  type: Extract<ExchangeType, 'MARKETPLACE' | 'URGENT'>
  message: string | null
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
  /** Cancel an identical open offer instead of answering `duplicate`. */
  replace: boolean
}

export type CreateExchangeOfferOutcome =
  | { kind: 'created'; offer: ExchangeRequest }
  | { kind: 'duplicate' }
  | { kind: 'invalid-class' }

/** One participant's move in a direct exchange, as the repository writes it. */
export type NewDirectExchangeItem = {
  userId: string
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
}

/**
 * A direct exchange to create: the two students and every move of the bundle,
 * one per participant per course unit. The caller has already validated the
 * classes, the periods, the enrollments and the permutation.
 */
export type NewDirectExchange = {
  creatorId: string
  /** The other student of the swap; becomes the offer's `targetUserId`. */
  targetUserId: string
  /** Every move, the creator's first. The first one is flattened onto the offer. */
  items: NewDirectExchangeItem[]
  /** Cancel an identical pending direct exchange the creator made instead of answering `duplicate`. */
  replace: boolean
}

export type CreateDirectExchangeOutcome =
  | { kind: 'created'; offer: ExchangeRequest }
  /** A pending direct exchange with exactly the same moves already involves the creator. */
  | { kind: 'duplicate'; createdByOtherStudent: boolean }

/** A creator editing the justification of their `URGENT` offer. */
export type UpdateOfferMessageRequest = {
  offerId: string
  message: string
}

export type UpdateOfferMessageOutcome =
  | { kind: 'updated'; offer: ExchangeRequest }
  | { kind: 'offer-not-found' }
  /** The offer is not `URGENT`, so it has no justification to edit. */
  | { kind: 'not-urgent'; type: Exclude<ExchangeType, 'URGENT'> }
  /** The offer already left `OPEN`, so its justification is frozen. */
  | { kind: 'offer-not-open'; status: Exclude<ExchangeOfferStatus, 'OPEN'> }

/**
 * The offer flows that turn into a cycle when a second student joins them.
 * `DIRECT` creates its cycle at creation (#867) and `AUTO_MATCH` belongs to the
 * deferred N-way matcher (#993), so neither goes through this write.
 */
export type MaterialiseCycleOrigin = Extract<ExchangeCycleOrigin, 'MARKETPLACE' | 'URGENT'>

/**
 * The offer to materialise and the second student joining it. The offer
 * supplies the creator's move; the second participant's move is its reverse,
 * since the claimer/assignee takes the class the offer leaves and gives up the
 * one it joins.
 */
export type MaterialiseCycleRequest = {
  offerId: string
  secondParticipantId: string
  origin: MaterialiseCycleOrigin
  /** Admin assignment: scope and role are re-checked under the write lock. */
  adminUserId?: string
}

/** What the write transaction produced, or why it left every row untouched. */
export type MaterialiseCycleOutcome =
  | { kind: 'created'; cycle: ExchangeCycle }
  | { kind: 'forbidden' }
  | { kind: 'offer-not-found' }
  | { kind: 'offer-not-open'; status: Exclude<ExchangeOfferStatus, 'OPEN'> }
  /**
   * A live (non-cancelled) cycle already cites the offer. This is the
   * single-claim invariant: a retried or concurrent claim must not create a
   * second one.
   */
  | { kind: 'cycle-already-exists' }
  /**
   * The second participant has no row. Their id is caller-supplied (an admin's
   * for `URGENT`), so it can be stale or mistyped; answering explicitly keeps
   * the client's mistake a 4xx instead of an FK driver error.
   */
  | { kind: 'participant-not-found' }

/** Cancels an offer and its live cycle; `reason` lands on every cancelled item's `statusReason`. */
export type CancelOfferRequest = {
  offerId: string
  reason: string
}

export type CancelOfferOutcome =
  | { kind: 'cancelled'; offer: ExchangeRequest }
  | { kind: 'offer-not-found' }
  | { kind: 'offer-closed'; status: Extract<ExchangeOfferStatus, 'CANCELLED' | 'EXPIRED'> }
  /** Every participant already accepted or an admin approved it, so the swap can no longer be cancelled. */
  | { kind: 'cycle-accepted' }

/** Cancels the offer's live cycle only; `reason` lands on every cancelled item's `statusReason`. */
export type WithdrawClaimRequest = {
  offerId: string
  reason: string
  /**
   * The live cycle the caller was authorised against, as read before the
   * lock. If the offer's live cycle is no longer this one once the lock is
   * taken, the withdrawal is refused with `claim-changed`: a cycle pins both
   * the claimer and the claim, so a claimer who withdrew and claimed again
   * counts as a new claim too.
   */
  cycleId: string | null
}

export type WithdrawClaimOutcome =
  | { kind: 'withdrawn'; offer: ExchangeRequest }
  | { kind: 'offer-not-found' }
  /** The claim was withdrawn or replaced since the caller read the offer. */
  | { kind: 'claim-changed' }
  | { kind: 'no-live-cycle' }
  /** Every participant already accepted or an admin approved it, so the swap can no longer be withdrawn. */
  | { kind: 'cycle-accepted' }

/** A participant accepting their side of the offer's live cycle. */
export type AcceptCycleRequest = {
  offerId: string
  userId: string
  /** When set, only this cycle is accepted, even if another claim has replaced it. */
  cycleId?: string
}

export type AcceptCycleOutcome =
  /** Also returned, unchanged, when the caller had already accepted. */
  | { kind: 'accepted'; cycle: ExchangeCycle }
  | { kind: 'offer-not-found' }
  | { kind: 'no-live-cycle' }
  /** The live cycle is not the requested `cycleId`, so nothing was written. */
  | { kind: 'claim-changed' }
  | { kind: 'not-participant' }

export type ExchangeVerificationCredential = {
  hash: string
  userId: string
  expiresAt: number
}

export type VerifyExchangeOutcome =
  | { kind: 'verified' }
  | { kind: 'token-not-found' }
  /** Names the offer and the cycle behind the link, so the recipient can revalidate that exact swap. */
  | { kind: 'token-expired'; exchangeId: string; cycleId: string }
  | { kind: 'token-used' }
  | { kind: 'cycle-unavailable' }

/** One move of the cycle an email link is about to confirm. */
export type ExchangeVerificationMove = Pick<
  ExchangeItem,
  'userId' | 'occurrenceId' | 'occurrenceYear' | 'fromClassId' | 'toClassId'
>

/** The live cycle a verification link resolves to before any acceptance is written. */
export type ExchangeVerificationTarget =
  | { kind: 'ok'; cycleId: string; items: ExchangeVerificationMove[] }
  | Exclude<VerifyExchangeOutcome, { kind: 'verified' }>
/**
 * One move a revalidation found unexecutable, with the sentence to store. The
 * composite key is the item's primary key: the same student can move twice in a
 * cycle that spans several occurrences (#976).
 */
export type RevalidatedInvalidItem = {
  userId: string
  occurrenceId: number
  occurrenceYear: number
  reason: string
}

/** A revalidation verdict to apply to the offer's live cycle. */
export type RevalidateCycleRequest = {
  offerId: string
  /** The live cycle the caller read and authorised against; re-checked under the lock. */
  cycleId: string
  /** Empty means every move still holds, so the cycle only gets a new timestamp. */
  invalidItems: RevalidatedInvalidItem[]
  /** Stored on every item that is not in `invalidItems` when the cycle is cancelled. */
  cancellationReason: string
}

export type RevalidateCycleOutcome =
  /** Every move still holds; `lastValidatedAt` was bumped and nothing else changed. */
  | { kind: 'validated'; cycle: ExchangeCycle }
  /** The listed items are `INVALID`, every other item is `CANCELLED`, and the cycle is `CANCELLED`. */
  | { kind: 'invalidated'; cycle: ExchangeCycle }
  | { kind: 'offer-not-found' }
  | { kind: 'no-live-cycle' }
  /** The live cycle is no longer the one the caller read, so nothing was written. */
  | { kind: 'cycle-changed' }
  /** Every participant already accepted or an admin approved it, so the swap can no longer be invalidated. */
  | { kind: 'cycle-accepted' }

export type ExchangeRepository = {
  findForUser(userId: string, filters: ExchangeRequestFilters): Promise<ExchangeRequestPage>
  /** Marketplace offers matching `filters`, newest first. */
  findMarketplace(filters: MarketplaceFilters): Promise<Page<MarketplaceOffer>>
  findRelated(filters: RelatedOfferFilters): Promise<Page<RelatedOffer>>
  /** One offer by id, with its cycle when it has been claimed or assigned. */
  findById(id: string): Promise<ExchangeRequest | null>
  /**
   * Creates the offer in one transaction, after cancelling an identical open
   * offer when `replace` is set. The caller must already have checked the
   * period and enrollment; this writes the offer and nothing else — no item,
   * no cycle.
   */
  createOffer(input: NewExchangeOffer): Promise<CreateExchangeOfferOutcome>
  /**
   * Creates a direct exchange in one transaction: the `DIRECT` offer
   * (`MATCHED`, `targetUserId` set, the creator's first move flat on it), its
   * `PENDING`/`UNTREATED` cycle with origin `DIRECT`, one participant row per
   * student, every item as `PENDING`, and the source link. Either every row is
   * written or none is.
   *
   * Both students are locked first, so two identical submissions (including
   * the mirror one by the other student) are serialized. A pending direct
   * cycle involving the creator with exactly the same moves answers
   * `duplicate`, unless `replace` is set and the creator made it, in which
   * case it is cancelled first.
   */
  createDirectExchange(input: NewDirectExchange): Promise<CreateDirectExchangeOutcome>
  /**
   * In one transaction, under the same offer lock as the other writes: sets
   * `message` on an `URGENT` offer that is still `OPEN`. The caller has
   * already checked who may edit; the offer's type and status are re-checked
   * here so a concurrent claim or cancel cannot slip between the checks and
   * the write. Any other type answers `not-urgent`, any other status
   * `offer-not-open`, and neither writes a row.
   */
  updateMessage(input: UpdateOfferMessageRequest): Promise<UpdateOfferMessageOutcome>
  /**
   * Builds the cycle a claimed or assigned offer produces, in one transaction:
   * the cycle itself (`PENDING`, `UNTREATED`, `origin`), one participant per
   * student, both moves, the source link, and the offer flipped to `MATCHED`
   * with `targetUserId` set. The offer must still be `OPEN`; a live cycle for
   * it answers `cycle-already-exists` and writes nothing. The caller must
   * have checked both sides' enrollments — the creator still holds
   * `fromClassId`, the second participant holds `toClassId` — exactly as
   * `createOffer` trusts the creator's enrollment check; a missing participant
   * row answers `participant-not-found`.
   */
  materialiseCycle(input: MaterialiseCycleRequest): Promise<MaterialiseCycleOutcome>
  /**
   * In one transaction, under the same offer lock as `materialiseCycle`: sets
   * the live `PENDING` cycle (if any) and every one of its items to
   * `CANCELLED` with `reason`, then the offer to `CANCELLED`. No row is
   * deleted. The caller has already checked who may cancel.
   */
  cancelOffer(input: CancelOfferRequest): Promise<CancelOfferOutcome>
  /**
   * In one transaction, under the same offer lock as `materialiseCycle`: sets
   * the live `PENDING` cycle and every one of its items to `CANCELLED` with
   * `reason`, then reopens the offer (`OPEN`, `targetUserId` cleared) so it can
   * be claimed again. No row is deleted. The caller has already checked who
   * may withdraw, against `cycleId`, which is re-checked under the lock.
   */
  withdrawClaim(input: WithdrawClaimRequest): Promise<WithdrawClaimOutcome>
  /**
   * In one transaction, under the offer lock: sets the caller's `PENDING`
   * items to `ACCEPTED`, mirrors their `acceptedAt` on the caller's
   * `ExchangeParticipant` row, and marks the cycle `ACCEPTED` once every item
   * is. A repeat accept writes nothing.
   */
  acceptCycle(input: AcceptCycleRequest): Promise<AcceptCycleOutcome>
  /**
   * Resolves a verification credential to its live cycle and moves without
   * writing, so callers can verify fresh enrollments before confirming.
   */
  resolveVerificationTarget(credential: ExchangeVerificationCredential): Promise<ExchangeVerificationTarget>
  /** Confirms the credential's participant under the cycle lock. */
  verifyCycleParticipant(credential: ExchangeVerificationCredential): Promise<VerifyExchangeOutcome>
  /**
   * In one transaction, under the offer lock: applies a revalidation verdict to
   * the offer's live cycle. With no `invalidItems` it only bumps
   * `lastValidatedAt`. Otherwise the listed items become `INVALID` with their
   * `reason`, every other item becomes `CANCELLED` with `cancellationReason`,
   * and both the cycle and the offer become `CANCELLED`; no row is deleted.
   * The caller has already decided which items failed; `cycleId` is re-checked
   * under the lock so a re-claim that landed since the read answers
   * `cycle-changed` instead of invalidating the new swap.
   */
  revalidateCycle(input: RevalidateCycleRequest): Promise<RevalidateCycleOutcome>
}
