import type {
  AdminExchangeCycleSummary,
  AdminExchangeListItem,
  AdminMarketplaceItem,
} from '@/domain/ports/admin-exchange.repository'

/** Dates cross the wire as ISO strings, as in the other exchange presenters. */
export function serializeAdminCycle(cycle: AdminExchangeCycleSummary) {
  return {
    ...cycle,
    lastValidatedAt: cycle.lastValidatedAt?.toISOString() ?? null,
    createdAt: cycle.createdAt.toISOString(),
    updatedAt: cycle.updatedAt.toISOString(),
  }
}

export function serializeAdminRequest(request: AdminExchangeListItem) {
  return {
    ...request,
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
    cycle: request.cycle ? serializeAdminCycle(request.cycle) : null,
  }
}

export function serializeAdminMarketplaceOffer(offer: AdminMarketplaceItem) {
  return { ...offer, createdAt: offer.createdAt.toISOString() }
}
