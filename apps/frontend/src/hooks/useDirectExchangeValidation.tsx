import exchangeRequestService from '../api/services/exchangeRequestService'
import useSWRMutation from 'swr/mutation'

export type DirectExchangeValidationResult = {
  valid: boolean
  last_validated: string | null
  cycle: Awaited<ReturnType<typeof exchangeRequestService.revalidate>>['cycle'] | null
}

export default function useValidateExchange(id: string, cycleId?: string | null) {
  const revalidate = async (): Promise<DirectExchangeValidationResult> => {
    const result = await exchangeRequestService.revalidate(id, cycleId ?? undefined)
    return {
      valid: result.valid,
      last_validated: result.cycle.lastValidatedAt,
      cycle: result.cycle,
    }
  }

  const { data, error, trigger, isMutating } = useSWRMutation(
    ['v1/exchanges', id, 'revalidate', cycleId ?? null],
    revalidate,
  )

  return {
    directExchangeValid: data?.valid ?? null,
    lastValidated: data?.last_validated ?? null,
    cycle: data?.cycle ?? null,
    error,
    trigger,
    isMutating,
  }
}
