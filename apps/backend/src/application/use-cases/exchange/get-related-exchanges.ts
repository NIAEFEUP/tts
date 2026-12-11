import { canReadExchange } from '@/application/use-cases/exchange/get-exchange'
import type { GetExchangeFailure } from '@/application/use-cases/exchange/get-exchange'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { ExchangeRepository, Page, RelatedOffer } from '@/domain/ports/exchange.repository'

type ClassifiedOffer = RelatedOffer & { relation: 'compatible' | 'conflicting' }
type GetRelatedExchangesResult = { kind: 'ok'; offers: Page<ClassifiedOffer> } | GetExchangeFailure

export function createGetRelatedExchanges(deps: { exchanges: ExchangeRepository; enrollments: EnrollmentRepository }) {
  return async function getRelatedExchanges(
    id: string,
    viewer: { id: string; isAdmin: boolean },
    pagination: { page: number; limit: number },
  ): Promise<GetRelatedExchangesResult> {
    const offer = await deps.exchanges.findById(id)
    if (!offer) return { kind: 'not-found' }

    if (!canReadExchange(offer, viewer)) {
      if (offer.type !== 'MARKETPLACE' || !(await deps.enrollments.isEnrolledInClass(viewer.id, offer.toClassId))) {
        return { kind: 'forbidden' }
      }
    }

    const offers = await deps.exchanges.findRelated({
      viewerId: viewer.id,
      isAdmin: viewer.isAdmin,
      offer,
      ...pagination,
    })
    const data = offers.data.map((candidate): ClassifiedOffer => ({
      ...candidate,
      relation:
        candidate.fromClassId === offer.toClassId && candidate.toClassId === offer.fromClassId
          ? 'compatible'
          : 'conflicting',
    }))

    return { kind: 'ok', offers: { ...offers, data } }
  }
}
