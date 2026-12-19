import { useContext, useState } from 'react'
import { MarketplaceRequest, UrgentRequest } from '../../../../../@types'
import ExchangeRequestCommonContext from '../../../../../contexts/ExchangeRequestCommonContext'
import SessionContext from '../../../../../contexts/SessionContext'
import { Card, CardContent, CardFooter } from '../../../../ui/card'
import { CommonCardHeader } from './CommonCardHeader'
import { ListRequestChanges } from './ListRequestChanges'
import { Button } from '../../../../ui/new/button'
import exchangeRequestService from '../../../../../api/services/exchangeRequestService'
import useCancelMarketplaceExchange from '../../../../../hooks/exchange/useCancelMarketplaceExchange'
import { MoonLoader } from 'react-spinners'
import { StudentRequestCardStatus } from '../../../../../utils/requests'
import { toast } from '../../../../ui/new/toaster'
import { SWRInfiniteKeyedMutator } from 'swr/infinite'

type Props = {
  request: MarketplaceRequest | UrgentRequest
  mutate: SWRInfiniteKeyedMutator<Promise<MarketplaceRequest[]>[]>
}

export const MineRequestCard = ({ request, mutate }: Props) => {
  const { open, setOpen, selectedOptions, setSelectedOptions, setSelectAll, togglePreview, setRequestStatus } =
    useContext(ExchangeRequestCommonContext)

  const [hovered, setHovered] = useState<boolean>(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await exchangeRequestService.updateMessage(String(request.id), draftMessage)
      await mutate()
      setEditing(false)
      toast({ title: 'Mensagem atualizada.' })
    } catch (error) {
      toast({
        title: 'Erro ao atualizar a mensagem.',
        description: error.message,
        variant: 'negative',
      })
    } finally {
      setSaving(false)
    }
  }

  const { trigger: cancelMarketplaceExchange, isMutating: cancelingMarketplaceExchange } = useCancelMarketplaceExchange(
    String(request.id),
  )

  const { user } = useContext(SessionContext)
  const canEditMessage =
    user.username === request.issuer_nmec && !request.accepted && !(request as MarketplaceRequest).canceled
  const [editing, setEditing] = useState(false)
  const [draftMessage, setDraftMessage] = useState('')
  const [saving, setSaving] = useState(false)

  return (
    <Card
      onMouseOver={() => {
        setHovered(true)
      }}
      onMouseLeave={() => {
        setHovered(false)
      }}
    >
      <CommonCardHeader
        name={request.issuer_name}
        username={user.username}
        request={request as MarketplaceRequest}
        hovered={hovered}
        openHook={[open, setOpen]}
        classUserGoesToName={request.type === 'directexchange' ? 'class_participant_goes_to' : 'class_issuer_goes_to'}
        showRequestStatus={true}
        hideAbility={false}
        hideHandler={() => {}}
      />
      <CardContent>
        {open && request.type === 'urgentexchange' && (
          <div className="px-4">
            {canEditMessage ? (
              editing ? (
                <div className="flex flex-col gap-2">
                  <textarea
                    className="w-full border rounded-md p-2"
                    rows={3}
                    maxLength={2048}
                    aria-label="Mensagem do pedido urgente"
                    value={draftMessage}
                    onChange={(e) => setDraftMessage(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button size="md" disabled={saving || !draftMessage.trim()} onClick={handleSave}>
                      Guardar
                    </Button>
                    <Button
                      variant="outline"
                      size="md"
                      disabled={saving}
                      onClick={() => {
                        setEditing(false)
                      }}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <div className="flex-1">{(request as UrgentRequest).message}</div>
                  <Button
                    size="md"
                    onClick={() => {
                      setDraftMessage((request as UrgentRequest).message ?? '')
                      setEditing(true)
                    }}
                  >
                    Editar
                  </Button>
                </div>
              )
            ) : (
              (request as UrgentRequest).message && <div>{(request as UrgentRequest).message}</div>
            )}
          </div>
        )}
        {open && (
          <>
            {request.options.map((option) => (
              <ListRequestChanges
                key={request.id}
                option={option}
                selectedOptionsHook={[selectedOptions, setSelectedOptions]}
                setSelectAll={setSelectAll}
                togglePreview={togglePreview}
                showChooseCheckbox={false}
                type={request.type}
                userWillExchangeTo={option.other_student ? `${option.other_student}` : null}
              />
            ))}
          </>
        )}
      </CardContent>
      <CardFooter className={open ? '' : 'hidden'}>
        {!(request as MarketplaceRequest).canceled && !request.accepted && request.type != 'urgentexchange' && (
          <Button
            variant="destructive"
            size="md"
            disabled={cancelingMarketplaceExchange}
            onClick={async () => {
              try {
                await cancelMarketplaceExchange()
                setRequestStatus(StudentRequestCardStatus.CANCELED)
                mutate()
              } catch (error) {
                toast({
                  title: 'Erro ao cancelar o pedido.',
                  description: error.message,
                  variant: 'negative',
                })
              }
            }}
          >
            {cancelingMarketplaceExchange ? <MoonLoader size={20} /> : 'Cancelar'}
          </Button>
        )}
      </CardFooter>
    </Card>
  )
}
