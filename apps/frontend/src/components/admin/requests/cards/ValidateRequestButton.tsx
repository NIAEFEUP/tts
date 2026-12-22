import { useSWRConfig } from 'swr'
import useDirectExchangeValidation, {
  type DirectExchangeValidationResult,
} from '../../../../hooks/useDirectExchangeValidation'
import { isAdminExchangeKey } from '../../../../utils/admin/exchanges'
import { Button } from '../../../ui/new/button'
import { toast } from '../../../ui/new/toaster'

type Props = {
  id: string
  cycleId?: string | null
  onValidation: (result: DirectExchangeValidationResult) => void
}

export const ValidateRequestButton = ({ id, cycleId, onValidation }: Props) => {
  const { trigger, isMutating } = useDirectExchangeValidation(id, cycleId)
  const { mutate } = useSWRConfig()

  return (
    <Button
      variant="primary"
      disabled={isMutating}
      onClick={async () => {
        try {
          const result = await trigger()
          onValidation(result)
        } catch (error) {
          console.error(error)
          toast({
            title: 'Erro ao validar o pedido.',
            description: error instanceof Error ? error.message : undefined,
            variant: 'negative',
          })
          // The cycle may have been replaced/cancelled/marked final since it loaded.
          void mutate(isAdminExchangeKey, undefined, { revalidate: true, populateCache: false }).catch((err) =>
            console.error(err),
          )
        }
      }}
    >
      {isMutating ? '...' : 'Validar'}
    </Button>
  )
}
