import useSWRMutation from 'swr/mutation'
import exchangeRequestService from '../../api/services/exchangeRequestService'

export default (id: string) => {
  const { error, trigger, isMutating } = useSWRMutation(`exchange-withdraw-claim-${id}`, () =>
    exchangeRequestService.withdrawClaim(id),
  )

  return {
    error,
    trigger,
    isMutating,
  }
}
