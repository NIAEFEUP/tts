import type { ExchangeRepository, ExchangeRequest } from '@/domain/ports/exchange.repository'

/** Why a caller cannot read the offer. */
export type GetExchangeFailure = { kind: 'not-found' } | { kind: 'forbidden' }

export type GetExchangeResult = { kind: 'ok'; offer: ExchangeRequest } | GetExchangeFailure

/**
 * Reads one offer for a viewer. It is visible to its creator, its target user
 * (once an urgent offer is assigned or a marketplace offer is claimed), and to
 * admins. Everyone else gets `forbidden`, including a student who could browse
 * the same marketplace offer from the list endpoint.
 */
export function createGetExchange(deps: { exchanges: ExchangeRepository }) {
  return async function getExchange(id: string, viewer: { id: string; isAdmin: boolean }): Promise<GetExchangeResult> {
    const offer = await deps.exchanges.findById(id)
    if (!offer) return { kind: 'not-found' }

    const isParticipant = offer.creatorId === viewer.id || offer.targetUserId === viewer.id
    if (!isParticipant && !viewer.isAdmin) return { kind: 'forbidden' }

    return { kind: 'ok', offer }
  }
}
