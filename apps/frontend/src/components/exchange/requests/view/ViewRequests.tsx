import { PlusIcon } from '@heroicons/react/24/outline'
import { Dispatch, SetStateAction, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ClassDescriptor } from '../../../../@types'
import { MarketplaceOffer } from '../../../../api/services/exchangeRequestService'
import type { MyExchange } from '../../../../api/services/exchangeService'
import { CommonExchangeRequest } from '../../../../contexts/ExchangeRequestCommonContext'
import ScheduleContext from '../../../../contexts/ScheduleContext'
import SessionContext from '../../../../contexts/SessionContext'
import useMarketplaceRequests from '../../../../hooks/useMarketplaceRequests'
import { Desert } from '../../../svgs'
import { Button } from '../../../ui/new/button'
import { Skeleton } from '../../../ui/skeleton'
import { Tabs } from '../../../ui/new/tabs'
import { MarketplaceOfferCard } from './cards/MarketplaceOfferCard'
import { MyExchangeCard } from './cards/MyExchangeCard'
import { ViewRequestsFilters } from './ViewRequestsFilters'
import { ExchangeSidebarStatus } from '../../../../pages/Exchange'
import { MoonLoader } from 'react-spinners'

type Props = {
  setExchangeSidebarStatus: Dispatch<SetStateAction<ExchangeSidebarStatus>>
}

const requestTypeFilters = ['all', 'mine', 'received']

type RequestWithStatus = {
  accepted: boolean
  canceled: boolean
}

const isRequestVisible = (request: RequestWithStatus, filter: string) => {
  if (filter === 'all') return true
  if (filter === 'accepted') return request.accepted && !request.canceled
  if (filter === 'canceled') return request.canceled
  if (filter === 'pending') return !request.accepted && !request.canceled
  return false
}

const isMyExchange = (request: CommonExchangeRequest | MarketplaceOffer | MyExchange): request is MyExchange =>
  'issuerId' in request

const buildExchangePreview = (
  exchange: MyExchange,
  userId: string | undefined,
  originalSchedule: Array<ClassDescriptor>,
): Array<ClassDescriptor> | null => {
  if (!userId) return null

  const myMoves = exchange.moves.filter((move) => move.userId === userId)
  if (myMoves.length === 0) return null

  const movedAcronyms = new Set(myMoves.map((move) => move.preview?.courseInfo.acronym ?? move.course))
  const previewSchedule = originalSchedule.filter(
    (classDescriptor) => !movedAcronyms.has(classDescriptor.courseInfo.acronym),
  )

  for (const move of myMoves) {
    const preview = move.preview
    if (!preview) continue

    for (const slot of preview.destinationClass.slots) {
      previewSchedule.push({
        courseInfo: preview.courseInfo,
        classInfo: {
          id: preview.destinationClass.id,
          name: preview.destinationClass.name,
          filteredTeachers: [],
          slots: [slot],
        },
      })
    }
  }

  return previewSchedule
}

const EmptyRequestGuard = ({
  requests,
  children,
}: {
  requests: Array<CommonExchangeRequest | MarketplaceOffer | MyExchange>
  children: React.ReactNode
}) => {
  return (
    <>
      {requests.length === 0 ? (
        <div className="flex flex-col">
          <Desert className="w-full" />
          <p className="text-center">Não existem pedidos.</p>
        </div>
      ) : (
        <>{children}</>
      )}
    </>
  )
}

const RequestErrorState = ({ onRetry }: { onRetry: () => void }) => {
  return (
    <div className="flex flex-col items-center gap-3 py-6 text-center">
      <p className="text-sm text-muted-foreground">Não foi possível carregar os pedidos.</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Tentar novamente
      </Button>
    </div>
  )
}

const RequestCardSkeletons = () => {
  const skeletons = Array.from({ length: 3 }, (_, i) => (
    <div className="flex flex-row w-full space-x-4 items-center" key={`view-request-skeleton-${i}`}>
      <Skeleton className="h-12 w-12 rounded-full" />
      <div className="flex flex-col w-full space-y-2">
        <Skeleton className="h-4 w-full" />
        <div className="w-1/2 flex flex-row space-x-2">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    </div>
  ))

  return <>{skeletons}</>
}

const ViewMoreButton = ({
  hasNext,
  setSize,
  size,
  isValidating,
}: {
  hasNext: boolean
  setSize: Dispatch<SetStateAction<number>>
  size: number
  isValidating: boolean
}) => {
  return (
    <>
      {hasNext && (
        <div className="pt-2">
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => {
              setSize(size + 1)
            }}
          >
            {isValidating ? <MoonLoader size={20} /> : 'Ver mais'}
          </Button>
        </div>
      )}
    </>
  )
}

export const ViewRequests = ({ setExchangeSidebarStatus }: Props) => {
  const { originalExchangeSchedule, setExchangeSchedule } = useContext(ScheduleContext)
  const { user } = useContext(SessionContext)
  const requestCardsContainerRef = useRef(null)
  const previewActiveRef = useRef(false)
  const previewBaselineRef = useRef(originalExchangeSchedule)
  const [hiddenRequests, setHiddenRequests] = useState<Set<string | number>>(new Set())
  const [currentRequestTypeFilter, setCurrentRequestTypeFilter] = useState<number>(0)
  const [filterCourseUnitNames, setFilterCourseUnitNames] = useState<Set<number>>(new Set())
  const [classesFilter, setClassesFilter] = useState<Map<string, Set<string>>>(new Map())
  const [requestStateFilter, setRequestStateFilter] = useState<string>('all')
  const [chosenRequest, setChosenRequest] = useState<CommonExchangeRequest | null>(null)
  const [previewedExchangeId, setPreviewedExchangeId] = useState<string | null>(null)

  const { requests, size, setSize, isLoading, hasNext, isValidating, error, mutate } = useMarketplaceRequests(
    filterCourseUnitNames,
    requestTypeFilters[currentRequestTypeFilter],
    classesFilter,
  )

  const myRequests = ((requests ?? []) as Array<CommonExchangeRequest | MarketplaceOffer | MyExchange>)
    .filter(isMyExchange)
    .filter((request) => !hiddenRequests.has(request.id))

  const previewedExchange = useMemo(() => {
    if (!previewedExchangeId || currentRequestTypeFilter === 0) return null
    return myRequests.find((request) => request.id === previewedExchangeId) ?? null
  }, [currentRequestTypeFilter, myRequests, previewedExchangeId])

  useEffect(() => {
    previewBaselineRef.current = originalExchangeSchedule
  }, [originalExchangeSchedule])

  useEffect(() => {
    if (!previewedExchange) {
      if (previewActiveRef.current) {
        previewActiveRef.current = false
        setExchangeSchedule(previewBaselineRef.current)
      }
      return
    }

    const preview = buildExchangePreview(previewedExchange, user?.username, originalExchangeSchedule)
    if (!preview) {
      if (previewActiveRef.current) {
        previewActiveRef.current = false
        setExchangeSchedule(previewBaselineRef.current)
      }
      return
    }

    previewActiveRef.current = true
    setExchangeSchedule(preview)
  }, [originalExchangeSchedule, previewedExchange, setExchangeSchedule, user?.username])

  useEffect(
    () => () => {
      if (previewActiveRef.current) {
        previewActiveRef.current = false
        setExchangeSchedule(previewBaselineRef.current)
      }
    },
    [setExchangeSchedule],
  )

  const hideRequest = (id: string | number) => {
    setHiddenRequests((previous) => new Set(previous).add(id))
    setPreviewedExchangeId((current) => (current === id ? null : current))
  }

  const togglePreview = (id: string) => {
    setPreviewedExchangeId((current) => (current === id ? null : id))
  }

  return (
    <div className="relative flex flex-col items-start gap-y-4 w-full overflow-x-hidden">
      <div className="flex flex-row justify-between items-center w-full">
        <h1 className="font-bold text-xl">Pedidos</h1>
        <div className="flex flex-row gap-x-2">
          <Button
            className="add-item-button bg-primary hover:bg-primary/90 text-white"
            onClick={() => {
              setExchangeSidebarStatus(ExchangeSidebarStatus.CREATING_REQUEST)
              setExchangeSchedule(originalExchangeSchedule)
            }}
          >
            Criar pedido
            <PlusIcon className="h-5 w-5" />
          </Button>
        </div>
      </div>

      <Tabs
        defaultIndex={0}
        onChange={(index) => {
          setCurrentRequestTypeFilter(index)
          setPreviewedExchangeId(null)
        }}
        className="w-full flex flex-col"
      >
        <Tabs.Items className="flex flex-row justify-between w-full">
          <Tabs.Item className="flex-1">Todos</Tabs.Item>
          <Tabs.Item className="flex-1">Enviados</Tabs.Item>
          <Tabs.Item className="flex-1">Recebidos</Tabs.Item>
        </Tabs.Items>

        <Tabs.Panels className="grow w-full">
          {/* Todos */}
          <Tabs.Panel className="mt-4 w-full">
            <ViewRequestsFilters
              filterCourseUnitsHook={[filterCourseUnitNames, setFilterCourseUnitNames]}
              classesFilterHook={[classesFilter, setClassesFilter]}
              setRequestStateFilter={setRequestStateFilter}
              stateFilterActive={false}
            />
            <div ref={requestCardsContainerRef} className="mt-4 flex flex-col gap-y-3">
              {isLoading ? (
                <RequestCardSkeletons />
              ) : error && requests.length === 0 ? (
                <RequestErrorState onRetry={() => mutate()} />
              ) : (
                <EmptyRequestGuard requests={requests}>
                  {requests
                    ?.filter((offer): offer is MarketplaceOffer => Boolean(offer?.id) && 'occurrenceId' in offer)
                    .map((offer) => (
                      <MarketplaceOfferCard
                        key={offer.id}
                        offer={offer}
                        hiddenRequests={hiddenRequests}
                        setHiddenRequests={setHiddenRequests}
                        setChosenRequest={setChosenRequest}
                        chosenRequest={chosenRequest}
                        onClaimed={() => mutate()}
                      />
                    ))}
                  <ViewMoreButton hasNext={hasNext} setSize={setSize} size={size} isValidating={isValidating} />
                </EmptyRequestGuard>
              )}
            </div>
          </Tabs.Panel>

          {/* Enviados */}
          <Tabs.Panel className="mt-4 w-full">
            <ViewRequestsFilters
              filterCourseUnitsHook={[filterCourseUnitNames, setFilterCourseUnitNames]}
              classesFilterHook={[classesFilter, setClassesFilter]}
              setRequestStateFilter={setRequestStateFilter}
              stateFilterActive={true}
              courseFiltersActive={false}
            />
            <div className="mt-4 flex flex-col gap-y-3">
              {isLoading ? (
                <RequestCardSkeletons />
              ) : error && requests.length === 0 ? (
                <>
                  <RequestErrorState onRetry={() => mutate()} />
                  <ViewMoreButton hasNext={hasNext} setSize={setSize} size={size} isValidating={isValidating} />
                </>
              ) : (
                <>
                  {error && <RequestErrorState onRetry={() => mutate()} />}
                  <EmptyRequestGuard requests={myRequests}>
                    {myRequests
                      .filter((request) => isRequestVisible(request, requestStateFilter))
                      .map((request) => (
                        <MyExchangeCard
                          key={request.id}
                          exchange={request}
                          role="sent"
                          previewed={previewedExchangeId === request.id}
                          onTogglePreview={() => togglePreview(request.id)}
                          onHide={() => hideRequest(request.id)}
                          onChanged={() => mutate()}
                        />
                      ))}
                    <ViewMoreButton hasNext={hasNext} setSize={setSize} size={size} isValidating={isValidating} />
                  </EmptyRequestGuard>
                </>
              )}
            </div>
          </Tabs.Panel>

          {/* Recebidos */}
          <Tabs.Panel className="mt-4 w-full">
            <ViewRequestsFilters
              filterCourseUnitsHook={[filterCourseUnitNames, setFilterCourseUnitNames]}
              classesFilterHook={[classesFilter, setClassesFilter]}
              setRequestStateFilter={setRequestStateFilter}
              stateFilterActive={true}
              courseFiltersActive={false}
            />
            <div className="mt-4 flex flex-col gap-y-3">
              {isLoading ? (
                <RequestCardSkeletons />
              ) : error && requests.length === 0 ? (
                <>
                  <RequestErrorState onRetry={() => mutate()} />
                  <ViewMoreButton hasNext={hasNext} setSize={setSize} size={size} isValidating={isValidating} />
                </>
              ) : (
                <>
                  {error && <RequestErrorState onRetry={() => mutate()} />}
                  <EmptyRequestGuard requests={myRequests}>
                    {myRequests
                      .filter((request) => isRequestVisible(request, requestStateFilter))
                      .map((request) => (
                        <MyExchangeCard
                          key={request.id}
                          exchange={request}
                          role="received"
                          previewed={previewedExchangeId === request.id}
                          onTogglePreview={() => togglePreview(request.id)}
                          onHide={() => hideRequest(request.id)}
                          onChanged={() => mutate()}
                        />
                      ))}
                    <ViewMoreButton hasNext={hasNext} setSize={setSize} size={size} isValidating={isValidating} />
                  </EmptyRequestGuard>
                </>
              )}
            </div>
          </Tabs.Panel>
        </Tabs.Panels>
      </Tabs>
    </div>
  )
}
