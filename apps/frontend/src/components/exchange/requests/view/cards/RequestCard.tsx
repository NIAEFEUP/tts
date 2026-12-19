import { useContext, useState, useEffect } from 'react'
import { Button } from '../../../../ui/new/button'
import { Card, CardContent, CardFooter } from '../../../../ui/card'
import { Divider } from '../../../../ui/new/divider'
import { ListRequestChanges, OptionOrder } from './ListRequestChanges'
import ExchangeRequestCommonContext from '../../../../../contexts/ExchangeRequestCommonContext'
import { CommonCardHeader } from './CommonCardHeader'
import ConflictsContext from '../../../../../contexts/ConflictsContext'
import { toast } from '../../../../ui/new/toaster'
import useMarketplaceAcceptExchange from '../../../../../hooks/useMarketplaceAcceptExchange'
import { MoonLoader } from 'react-spinners'
import { SWRInfiniteKeyedMutator } from 'swr/infinite'
import { MarketplaceRequest } from '../../../../../@types'

type Props = {
  mutate?: SWRInfiniteKeyedMutator<Promise<MarketplaceRequest[]>[]>
}

export const RequestCard = ({ mutate }: Props) => {
  const {
    chosenRequest,
    hiddenRequests,
    request,
    open,
    setOpen,
    selectedOptions,
    setSelectedOptions,
    setSelectAll,
    hide,
    togglePreview,
    setHiddenRequests,
  } = useContext(ExchangeRequestCommonContext)

  const [hovered, setHovered] = useState<boolean>(false)

  const { conflictSeverity } = useContext(ConflictsContext)

  const { trigger: claimOffer, isMutating: isProcessingExchangeProposal } = useMarketplaceAcceptExchange(
    String(request.id),
  )

  useEffect(() => {
    if (chosenRequest?.id !== request.id) {
      setOpen(false)
    }
  }, [chosenRequest])

  const submitExchange = async (e) => {
    e.preventDefault()

    try {
      await claimOffer()
      toast({
        title: 'Troca proposta com sucesso!',
        description:
          'Aceita a troca na aba "Recebidos". Fica pendente até a outra pessoa a aceitar e a administração a aprovar.',
      })
      // Closing restores the schedule before the card is hidden and refetched away.
      setOpen(false)
      setHiddenRequests((hidden) => new Set(hidden).add(request.id))
      mutate?.()
    } catch (error) {
      toast({
        title: 'Erro ao propor a troca.',
        description: error.message,
        variant: 'negative',
      })
    }
  }

  return (
    <>
      {request.type === 'marketplaceexchange' && (
        <Card
          onMouseOver={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          key={request.id}
          className={`shadow-md exchange-request-card ${hiddenRequests.has(request.id) ? 'hidden' : ''}`}
        >
          <CommonCardHeader
            name={request.issuer_name}
            username={request.issuer_nmec}
            hovered={hovered}
            request={request}
            openHook={[open, setOpen]}
            showRequestStatus={false}
            hideAbility={false}
            hideHandler={hide}
            classUserGoesToName="class_issuer_goes_from"
          />

          <CardContent className={`p-0 px-4 ${open ? '' : 'hidden'}`}>
            {request.options?.map((option) => (
              <ListRequestChanges
                key={crypto.randomUUID()}
                option={option}
                selectedOptionsHook={[selectedOptions, setSelectedOptions]}
                setSelectAll={setSelectAll}
                togglePreview={togglePreview}
                type={'marketplaceexchange'}
                showChooseCheckbox={false}
                optionOrder={OptionOrder.FROM_TO}
              />
            ))}
          </CardContent>
          {open && (
            <div className="px-4 mb-2">
              <Divider />
            </div>
          )}
          <CardFooter className={open ? '' : 'hidden'}>
            <div className="flex flex-col w-full space-y-3">
              <form className="flex justify-center">
                <Button
                  type="submit"
                  size="md"
                  onClick={!conflictSeverity ? submitExchange : () => {}}
                  className={
                    conflictSeverity
                      ? 'bg-red-400 cursor-not-allowed opacity-50'
                      : 'bg-green-600 text-white hover:bg-green-700 w-full'
                  }
                  disabled={conflictSeverity || isProcessingExchangeProposal}
                >
                  {isProcessingExchangeProposal ? <MoonLoader size={20} /> : <span>Propôr troca</span>}
                </Button>
              </form>
            </div>
          </CardFooter>
        </Card>
      )}
    </>
  )
}
