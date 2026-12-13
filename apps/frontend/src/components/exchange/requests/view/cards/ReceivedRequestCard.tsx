import { useContext, useState } from 'react'
import { DirectExchangeParticipant, DirectExchangeRequest, MarketplaceRequest } from '../../../../../@types'
import ExchangeRequestCommonContext from '../../../../../contexts/ExchangeRequestCommonContext'
import SessionContext from '../../../../../contexts/SessionContext'
import { DirectExchangePendingMotive } from '../../../../../utils/exchange'
import { Button } from '../../../../ui/new/button'
import { Card, CardContent, CardFooter } from '../../../../ui/card'
import { CommonCardHeader } from './CommonCardHeader'
import { ListRequestChanges } from './ListRequestChanges'
import useAcceptDirectExchange from '../../../../../hooks/exchange/useAcceptDirectExchange'
import useWithdrawExchangeClaim from '../../../../../hooks/exchange/useWithdrawExchangeClaim'
import { MoonLoader } from 'react-spinners'
import { SWRInfiniteKeyedMutator } from 'swr/infinite'
import { toast } from '../../../../ui/new/toaster'
import { StudentRequestCardStatus } from '../../../../../utils/requests'

type Props = {
  request: DirectExchangeRequest
  mutate: SWRInfiniteKeyedMutator<Promise<MarketplaceRequest[]>[]>
}

export const ReceivedRequestCard = ({ request, mutate }: Props) => {
  const {
    open,
    setOpen,
    selectedOptions,
    setSelectedOptions,
    setSelectAll,
    togglePreview,
    requestStatus,
    setRequestStatus,
    setRequest,
  } = useContext(ExchangeRequestCommonContext)
  const [hovered, setHovered] = useState<boolean>(false)

  const { user } = useContext(SessionContext)

  const { trigger: acceptDirectExchange, isMutating: isAcceptingDirectExchange } = useAcceptDirectExchange(
    String(request?.id),
  )
  // Backs out of the swap through the claim route. Cancelling the offer itself is the creator's call.
  const { trigger: withdrawClaim, isMutating: isWithdrawingClaim } = useWithdrawExchangeClaim(String(request?.id))

  const showActions = !request?.accepted && !request?.canceled && requestStatus !== StudentRequestCardStatus.CANCELED

  return (
    <>
      {request?.type === 'directexchange' && (
        <Card
          className="exchange-request-card"
          onMouseOver={() => {
            setHovered(true)
          }}
          onMouseLeave={() => {
            setHovered(false)
          }}
        >
          <CommonCardHeader
            name={request.issuer_name}
            username={request.issuer_nmec}
            request={request}
            hovered={hovered}
            openHook={[open, setOpen]}
            showRequestStatus={true}
            hideAbility={false}
            hideHandler={() => {}}
            classUserGoesToName="class_participant_goes_to"
            showPendingMotive={true}
          />
          <CardContent className="p-0 px-4">
            {open && (
              <>
                {request.options
                  .filter((option) => option.participant_nmec === user?.username)
                  .map((option) => (
                    <ListRequestChanges
                      key={option.course_info.id}
                      option={option}
                      selectedOptionsHook={[selectedOptions, setSelectedOptions]}
                      setSelectAll={setSelectAll}
                      togglePreview={togglePreview}
                      type={'directexchange'}
                      showChooseCheckbox={false}
                      userWillExchangeTo={
                        request.options.find(
                          (o: DirectExchangeParticipant) =>
                            o.class_participant_goes_from.id === option.class_participant_goes_to.id,
                        )?.participant_name
                      }
                    />
                  ))}
              </>
            )}
          </CardContent>
          <CardFooter className={open ? '' : 'hidden'}>
            <div className="flex flex-row justify-between w-full items-center">
              <form className="flex flex-row gap-2">
                {showActions && request.pending_motive === DirectExchangePendingMotive.USER_DID_NOT_ACCEPT && (
                  <Button
                    type="submit"
                    size="md"
                    disabled={isAcceptingDirectExchange || isWithdrawingClaim}
                    onClick={async (e) => {
                      e.preventDefault()

                      try {
                        await acceptDirectExchange()
                        toast({
                          title: 'Troca aceite com sucesso!',
                          description: 'A troca foi aceite com sucesso.',
                        })

                        setRequestStatus(StudentRequestCardStatus.PENDING)
                        setRequest({ ...request, pending_motive: DirectExchangePendingMotive.OTHERS_DID_NOT_ACCEPT })
                        mutate()
                      } catch (error) {
                        toast({
                          title: 'Erro ao aceitar troca.',
                          description: error.message,
                          variant: 'negative',
                        })
                      }
                    }}
                  >
                    {isAcceptingDirectExchange ? <MoonLoader size={20} /> : <span>Aceitar</span>}
                  </Button>
                )}
                {showActions && (
                  <Button
                    variant="outline"
                    size="md"
                    disabled={isAcceptingDirectExchange || isWithdrawingClaim}
                    onClick={async (e) => {
                      e.preventDefault()

                      try {
                        await withdrawClaim()
                        toast({ title: 'Recusaste a troca.' })

                        setRequestStatus(StudentRequestCardStatus.CANCELED)
                        mutate()
                      } catch (error) {
                        toast({
                          title: 'Erro ao recusar a troca.',
                          description: error.message,
                          variant: 'negative',
                        })
                      }
                    }}
                  >
                    {isWithdrawingClaim ? <MoonLoader size={20} /> : <span>Recusar</span>}
                  </Button>
                )}
              </form>
            </div>
          </CardFooter>
        </Card>
      )}
    </>
  )
}
