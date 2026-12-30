import { Dispatch, SetStateAction, useContext, useState } from 'react'
import { MarketplaceOffer } from '../../../../api/services/exchangeRequestService'
import { CommonExchangeRequest } from '../../../../contexts/ExchangeRequestCommonContext'
import ScheduleContext from '../../../../contexts/ScheduleContext'
import { Checkbox } from '../../../ui/checkbox'
import { Button } from '../../../ui/new/button'
import { MarketplaceOfferCard } from '../view/cards/MarketplaceOfferCard'
import { CurrentView } from './CustomizeRequest'

type Props = {
  offers: MarketplaceOffer[]
  setCurrentView: Dispatch<SetStateAction<CurrentView>>
  setUrgentMessage: Dispatch<SetStateAction<boolean>>
  onClaimed: () => void
}

// Stable on purpose: the cards release their preview whenever this function changes.
const keepSchedule = () => {}

export const RelatedExchanges = ({ offers, setCurrentView, setUrgentMessage, onClaimed }: Props) => {
  const schedule = useContext(ScheduleContext)
  const [hiddenRequests, setHiddenRequests] = useState<Set<string | number>>(new Set())
  const [chosenRequest, setChosenRequest] = useState<CommonExchangeRequest | null>(null)

  return (
    <>
      <div className="flex flex-row items-center gap-x-2">
        <Checkbox
          id="related-urgent-checkbox"
          onClick={() => {
            setUrgentMessage(true)
            setCurrentView(CurrentView.CONFIRMATION)
          }}
        />
        <label htmlFor="related-urgent-checkbox" className="text-sm cursor-pointer select-none">
          O meu pedido é urgente por razões médicas ou outras
        </label>
      </div>
      <div className="flex flex-col gap-y-3 max-h-[50dvh] overflow-y-auto">
        {/* The timetable already shows the draft, which is the same move these offers make, so the
            cards must not replace it or reset it when they close. */}
        <ScheduleContext.Provider value={{ ...schedule, setExchangeSchedule: keepSchedule }}>
          {offers.map((offer) => (
            <MarketplaceOfferCard
              key={offer.id}
              offer={offer}
              hiddenRequests={hiddenRequests}
              setHiddenRequests={setHiddenRequests}
              chosenRequest={chosenRequest}
              setChosenRequest={setChosenRequest}
              onClaimed={onClaimed}
            />
          ))}
        </ScheduleContext.Provider>
      </div>
      <Button variant="outline" className="w-full" onClick={() => setCurrentView(CurrentView.CONFIRMATION)}>
        Continuar com o meu pedido
      </Button>
    </>
  )
}
