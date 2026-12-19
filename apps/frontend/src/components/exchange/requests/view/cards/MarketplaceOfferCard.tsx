import { Dispatch, SetStateAction, useMemo } from 'react'
import { SWRInfiniteKeyedMutator } from 'swr/infinite'
import { ClassInfo, V1MarketplaceRequest } from '../../../../../@types'
import { ExchangeMetadata, MarketplaceOffer } from '../../../../../api/services/exchangeRequestService'
import { CommonExchangeRequest } from '../../../../../contexts/ExchangeRequestCommonContext'
import useRequestCardCourseMetadata from '../../../../../hooks/useRequestCardCourseMetadata'
import { Button } from '../../../../ui/new/button'
import { Skeleton } from '../../../../ui/skeleton'
import { CommonRequestCard } from './CommonRequestCard'
import { RequestCard } from './RequestCard'

type Props = {
  offer: MarketplaceOffer
  hiddenRequests: Set<string | number>
  setHiddenRequests: Dispatch<SetStateAction<Set<string | number>>>
  chosenRequest: CommonExchangeRequest | null
  setChosenRequest: Dispatch<SetStateAction<CommonExchangeRequest | null>>
  mutate?: SWRInfiniteKeyedMutator<any>
}

const fallbackClass = (classId: number): ClassInfo => ({
  id: classId,
  name: String(classId),
  filteredTeachers: [],
  slots: [],
})

const toMarketplaceRequest = (offer: MarketplaceOffer, metadata: ExchangeMetadata): V1MarketplaceRequest => {
  const fromClass = metadata.classes.find((c) => c.id === offer.fromClassId) ?? fallbackClass(offer.fromClassId)
  const toClass = metadata.classes.find((c) => c.id === offer.toClassId) ?? fallbackClass(offer.toClassId)

  return {
    id: offer.id,
    type: 'marketplaceexchange',
    issuer_name: offer.creator.name,
    issuer_nmec: offer.creator.id,
    date: offer.createdAt,
    accepted: offer.status === 'MATCHED',
    canceled: offer.status === 'CANCELLED' || offer.status === 'EXPIRED',
    admin_state: '',
    options: [
      {
        course_info: metadata,
        course_unit_id: metadata.course_unit_id,
        class_issuer_goes_from: fromClass,
        class_issuer_goes_to: toClass,
      },
    ],
  }
}

export const MarketplaceOfferCard = ({
  offer,
  hiddenRequests,
  setHiddenRequests,
  chosenRequest,
  setChosenRequest,
  mutate,
}: Props) => {
  const {
    data: metadata,
    isLoading,
    error,
    refresh,
  } = useRequestCardCourseMetadata(offer.occurrenceId, offer.occurrenceYear)

  const request = useMemo(() => (metadata ? toMarketplaceRequest(offer, metadata) : null), [offer, metadata])

  if (request) {
    return (
      <CommonRequestCard
        request={request}
        hiddenRequests={hiddenRequests}
        setHiddenRequests={setHiddenRequests}
        chosenRequest={chosenRequest}
        setChosenRequest={setChosenRequest}
        type={request.type}
      >
        <RequestCard mutate={mutate} />
      </CommonRequestCard>
    )
  }

  if (error) {
    return (
      <div className="flex flex-row w-full items-center justify-between gap-4 p-4 border rounded-xl">
        <p className="text-sm text-muted-foreground">Não foi possível carregar este pedido.</p>
        <Button variant="outline" size="sm" onClick={() => refresh()}>
          Tentar novamente
        </Button>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="flex flex-row w-full space-x-4 items-center p-4 border rounded-xl">
        <Skeleton className="h-10 w-10 rounded-full" />
        <div className="flex flex-col w-full space-y-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      </div>
    )
  }

  return null
}
