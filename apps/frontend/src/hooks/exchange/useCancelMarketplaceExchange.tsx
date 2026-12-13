import useSWRMutation from 'swr/mutation'
import exchangeRequestService from '../../api/services/exchangeRequestService'

export default (id: string) => {
  const { error, trigger, isMutating } = useSWRMutation(`exchange-cancel-${id}`, () =>
    exchangeRequestService.cancelOffer(id),
  )

  return {
    error,
    trigger,
    isMutating,
  }
}
