import useSWRMutation from 'swr/mutation'
import exchangeRequestService from '../api/services/exchangeRequestService'

export default (id: string) => {
  const { error, trigger, isMutating } = useSWRMutation(`exchange-claim-${id}`, () =>
    exchangeRequestService.claimOffer(id),
  )

  return {
    error,
    trigger,
    isMutating,
  }
}
