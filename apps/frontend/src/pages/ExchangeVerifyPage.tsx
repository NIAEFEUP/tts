import { useLocation } from 'react-router-dom'
import useExchangeVerify from '../hooks/useExchangeVerify'
import { ExchangeVerifyStatus } from '../components/exchange/verify/ExchangeVerifyStatus'
import { MoonLoader } from 'react-spinners'
import { Button } from '../components/ui/new/button'

/**
 * After the user submits an exchange, verification links will be sent to the participants
 * involved in the exchange.
 *
 * This page will be rendered when the user goes into the link that we sent to their emails.
 *
 * The link carries the token in the URL fragment, which keeps it out of request URLs and server logs.
 * We make a request to the backend to verify the token and then tell the user if it is valid or not.
 *
 */
const ExchangeVerifyPage = () => {
  const token = useLocation().hash.slice(1)
  const { verified, expired, loading, exchange_id, cycle_id, error, mutate } = useExchangeVerify(token)

  return (
    <div className="flex flex-col grow items-center justify-center min-h-screen mb-48">
      {loading ? (
        <div>
          <MoonLoader size={20} />
        </div>
      ) : error ? (
        <div className="flex flex-col items-center gap-y-4 px-4 text-center">
          <p>Não foi possível verificar a troca. Verifica a tua ligação e tenta novamente.</p>
          <Button size="md" variant="outline" onClick={() => mutate()}>
            Tentar novamente
          </Button>
        </div>
      ) : (
        <ExchangeVerifyStatus
          key={token}
          verified={verified}
          expired={expired}
          exchange_id={exchange_id}
          cycle_id={cycle_id}
        />
      )}
    </div>
  )
}

export default ExchangeVerifyPage
