'use client'

import { Dispatch, SetStateAction, useContext, useEffect, useRef, useState } from 'react'
import { CreateRequestData } from '../../../../@types'
import { Button } from '../../../ui/new/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../../../ui/dialog'
import { ExchangeSubmissionConfirmation } from './ExchangeSubmissionConfirmation'
import { RelatedExchanges } from './RelatedExchanges'
import { CurrentView } from './CustomizeRequest'
import exchangeRequestService, { MarketplaceOffer } from '../../../../api/services/exchangeRequestService'
import exchangeService, { buildDirectExchangeItems } from '../../../../api/services/exchangeService'
import { readEdenError } from '../../../../api/errors'
import Alert, { AlertType } from '../../../planner/Alert'
import { AlertCircle, CheckCircle, XCircle } from 'lucide-react'
import { exchangeErrorToText } from '../../../../utils/error'
import { useNavigate } from 'react-router-dom'
import { useSWRConfig } from 'swr'
import { MoonLoader } from 'react-spinners'
import ConflictsContext from '../../../../contexts/ConflictsContext'

type Props = {
  requests: Map<number, CreateRequestData>
  previewingFormHook: [boolean, Dispatch<SetStateAction<boolean>>]
  currentView: CurrentView
  setCurrentView: Dispatch<SetStateAction<CurrentView>>
  relatedExchanges: MarketplaceOffer[]
  relatedExchangesFailed: boolean
}

const sameMarketplaceRequest = (a: CreateRequestData, b: CreateRequestData) =>
  a.occurrenceId === b.occurrenceId &&
  a.occurrenceYear === b.occurrenceYear &&
  a.fromClassId === b.fromClassId &&
  a.toClassId === b.toClassId &&
  a.classNameRequesterGoesFrom === b.classNameRequesterGoesFrom &&
  a.classNameRequesterGoesTo === b.classNameRequesterGoesTo &&
  a.other_student?.userId === b.other_student?.userId

const PreviewRequestForm = ({
  requests,
  previewingFormHook,
  currentView,
  relatedExchanges,
  relatedExchangesFailed,
  setCurrentView,
}: Props) => {
  const navigate = useNavigate()
  const { mutate: globalMutate } = useSWRConfig()
  const requestsRef = useRef(requests)
  const submittingRef = useRef(false)

  useEffect(() => {
    requestsRef.current = requests
  }, [requests])

  const [previewingForm, setPreviewingForm] = previewingFormHook
  const [sendUrgentMessage, setSendUrgentMessage] = useState<boolean>(false)
  const [submittingRequest, setSubmittingRequest] = useState<boolean>(false)
  const [hasDuplicate, setHasDuplicate] = useState<boolean>(false)
  const [completedRequests, setCompletedRequests] = useState<Set<number>>(new Set())

  // Reset duplicate and partial submission state when requests change
  useEffect(() => {
    if (submittingRef.current) return
    setHasDuplicate(false)
    setCompletedRequests(new Set())
  }, [requests])

  const [error, setError] = useState<string>('')

  const allRequests = Array.from(requests.values())
  const isDirect = allRequests.some((request) => request.other_student)

  const partialSubmissionNotice =
    completedRequests.size > 0 ? (
      <Alert type={AlertType.warning}>
        <p className="text-sm">
          Já foram submetidas {completedRequests.size} de {requests.size} unidades curriculares. Ao submeter novamente,
          apenas as restantes serão enviadas.
        </p>
      </Alert>
    ) : null

  const submitRequest = async (urgentMessage: string) => {
    submittingRef.current = true
    setSubmittingRequest(true)

    const completed = new Set(completedRequests)
    const pending = new Map(Array.from(requests.entries()).filter(([key]) => !completed.has(key)))
    const submittedSnapshot = new Map(requests)
    const replace = hasDuplicate // If there's a duplicate, ask to replace it

    try {
      if (isDirect) {
        const items = buildDirectExchangeItems(allRequests)
        await exchangeService.createExchange({ type: 'DIRECT', items }, { replace })
        setHasDuplicate(false)
        setCurrentView(CurrentView.ACCEPTANCE)
        return
      }

      await exchangeRequestService.submitExchangeRequest(pending, urgentMessage, replace, completed)
      await Promise.all([
        globalMutate((key) => Array.isArray(key) && key[0] === 'v1/users/me/exchanges'),
        globalMutate((key) => Array.isArray(key) && key[0] === 'v1/exchanges'),
      ])
      setCompletedRequests(new Set())
      setHasDuplicate(false)
      setCurrentView(CurrentView.ACCEPTANCE)
    } catch (e) {
      const nextCompleted = new Set<number>()
      for (const key of completed) {
        const submitted = submittedSnapshot.get(key)
        const current = requestsRef.current.get(key)
        if (submitted && current && sameMarketplaceRequest(submitted, current)) {
          nextCompleted.add(key)
        }
      }
      setCompletedRequests(nextCompleted)
      const apiError = readEdenError(e)
      if (apiError?.code === 'duplicate-request-by-other-student') {
        setCurrentView(CurrentView.FAILURE)
        setError(exchangeErrorToText[apiError.code])
      } else if (apiError?.code === 'duplicate-request') {
        setHasDuplicate(true)
      } else {
        console.error(e)
        setCurrentView(CurrentView.FAILURE)
        setError(
          apiError
            ? (exchangeErrorToText[apiError.code] ?? 'Ocorreu um erro inesperado. Tenta novamente.')
            : e instanceof Error
              ? e.message
              : 'Erro desconhecido',
        )
      }
    } finally {
      submittingRef.current = false
      setSubmittingRequest(false)
    }
  }

  const { conflictSeverity, hasSomeConflict } = useContext(ConflictsContext)

  return (
    <Dialog
      open={previewingForm}
      onOpenChange={(open) => {
        if (!open && submittingRequest) return
        setPreviewingForm(open)
      }}
    >
      <DialogTrigger asChild>
        <Button size="md" className="w-full bg-primary hover:bg-primary/90 text-white">
          Submeter pedido
        </Button>
      </DialogTrigger>

      <DialogContent className="flex flex-col max-w-lg">
        <div className="flex flex-col">
          <DialogHeader>
            <DialogTitle className="text-center mb-4">Prever visualização do pedido</DialogTitle>
          </DialogHeader>

          {currentView === CurrentView.CONFIRMATION && (
            <div className="flex flex-col gap-y-4 mb-4">
              {relatedExchangesFailed && (
                <Alert type={AlertType.warning}>
                  <p className="text-sm">
                    Não foi possível procurar pedidos compatíveis com o teu. Podes submeter o pedido na mesma.
                  </p>
                </Alert>
              )}

              {hasSomeConflict && (
                <Alert type={conflictSeverity ? AlertType.error : AlertType.warning}>
                  <p className="text-sm">
                    {conflictSeverity ? (
                      <>
                        Colisões com aulas práticas são <strong>severas</strong> e não é possível fazer trocas.
                      </>
                    ) : (
                      <>
                        Colisões com <strong>aulas teóricas e práticas</strong> só devem ser submetidas se forem
                        inevitáveis ou se for possível assistir à aula teórica noutro turno.
                      </>
                    )}
                  </p>
                </Alert>
              )}

              {hasDuplicate && (
                <Alert type={AlertType.warning}>
                  <p className="text-sm">
                    Foi detetado que já existe um pedido semelhante ao que estás a tentar submeter. Pretendes{' '}
                    <span className="font-bold">cancelar o pedido anterior</span> e submeter este novo pedido?
                  </p>
                </Alert>
              )}

              {partialSubmissionNotice}
            </div>
          )}

          <DialogDescription>
            {currentView === CurrentView.CONFIRMATION &&
              (isDirect
                ? 'Após submeteres o pedido, a proposta irá aparecer na aba "Recebidos" dos estudantes de destino que selecionaste para a poderem aceitar.'
                : 'Após submeteres o pedido, ele irá ser mostrado na página de visualização de pedidos.')}

            {currentView === CurrentView.OTHER_REQUESTS &&
              'Já existem pedidos compatíveis com o teu. Podes propor uma destas trocas ou continuar com o teu pedido.'}
          </DialogDescription>
        </div>

        {currentView === CurrentView.NONE && (
          <div role="status" className="flex flex-col items-center gap-y-4 py-6">
            <MoonLoader size={20} />
            <p className="text-sm text-muted-foreground">A procurar pedidos compatíveis com o teu...</p>
          </div>
        )}

        {currentView === CurrentView.OTHER_REQUESTS && (
          <RelatedExchanges
            setUrgentMessage={setSendUrgentMessage}
            setCurrentView={setCurrentView}
            offers={relatedExchanges}
            onClaimed={() => setPreviewingForm(false)}
          />
        )}

        {currentView === CurrentView.CONFIRMATION && (
          <ExchangeSubmissionConfirmation
            requests={requests}
            requestSubmitHandler={submitRequest}
            submittingRequest={submittingRequest}
            sendUrgentMessage={sendUrgentMessage}
            hasDuplicate={hasDuplicate}
            setSendUrgentMessage={setSendUrgentMessage}
          />
        )}

        {currentView === CurrentView.ACCEPTANCE && (
          <div className="flex flex-col items-center space-y-4 py-6">
            <CheckCircle className="h-16 w-16 text-green-500" />
            <div className="text-center space-y-2">
              <h3 className="text-lg font-semibold text-green-700">Pedido submetido com sucesso!</h3>
              <p className="text-sm text-muted-foreground">
                {isDirect
                  ? 'A proposta de troca foi enviada com sucesso. O estudante de destino pode aceitá-la na aba "Recebidos" da página de pedidos.'
                  : sendUrgentMessage
                    ? 'O pedido foi enviado para a comissão de inscrição de turmas.'
                    : 'O pedido de troca foi submetido no marketplace. Podes consultar o estado na aba "Enviados".'}
              </p>
            </div>
            <div className="flex space-x-2">
              <Button
                size="md"
                onClick={() => setPreviewingForm(false)}
                className="bg-green-600 text-white hover:bg-green-700"
              >
                Fechar
              </Button>
              <Button
                size="md"
                variant="outline"
                onClick={() => {
                  navigate(0)
                }}
              >
                Ver pedidos
              </Button>
            </div>
          </div>
        )}

        {currentView === CurrentView.FAILURE && (
          <div className="flex flex-col items-center space-y-4 py-6">
            <XCircle className="h-16 w-16 text-red-500" />
            <div className="text-center space-y-2">
              <h3 className="text-lg font-semibold text-red-700">Erro ao submeter o pedido</h3>
              <p className="text-sm text-muted-foreground">
                Não foi possível submeter o teu pedido devido ao seguinte erro:
              </p>
              <div className="bg-red-50 border border-red-200 rounded-md p-3 mt-2">
                <div className="flex items-center space-x-2">
                  <AlertCircle className="h-4 w-4 text-red-500 shrink-0" />
                  <p className="text-sm text-red-700 font-medium">{error}</p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                Podes tentar novamente alterando o teu pedido. Se achares que deveria ser um pedido válido contacta o NI
                (ni@aefeup.pt).
              </p>
            </div>
            {partialSubmissionNotice}
            {completedRequests.size > 0 && (
              <Button size="md" onClick={() => setCurrentView(CurrentView.CONFIRMATION)}>
                Tentar novamente
              </Button>
            )}
            <Button size="md" variant="outline" onClick={() => setPreviewingForm(false)}>
              Fechar
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export default PreviewRequestForm
