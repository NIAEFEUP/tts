import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../ui/card'
import type { MyExchange } from '../../../../../api/services/exchangeService'
import api from '../../../../../api/backend'

const statusLabels = {
  pending: 'Pendente',
  accepted: 'Aceite',
  canceled: 'Cancelado',
}

type Props = {
  exchange: MyExchange
}

export const MyExchangeCard = ({ exchange }: Props) => (
  <Card>
    <CardHeader className="flex flex-row gap-x-3 items-center p-4">
      <img
        className="w-10 h-10 rounded-full shadow-md"
        src={`${api.BACKEND_URL}/v1/students/${encodeURIComponent(exchange.issuerId)}/photo`}
        alt=""
      />
      <div className="flex flex-col w-full">
        <div className="flex flex-row justify-between items-center gap-x-2">
          <CardTitle>{exchange.issuerName}</CardTitle>
          <span className="text-sm">{statusLabels[exchange.status]}</span>
        </div>
        <CardDescription>
          {exchange.issuerId} · {new Date(exchange.createdAt).toLocaleDateString('pt-PT')}
        </CardDescription>
      </div>
    </CardHeader>
    <CardContent className="px-4 pb-4">
      <div className="flex flex-col gap-y-2">
        {exchange.moves.map((move, index) => (
          <div key={`${move.userId}-${move.course}-${index}`} className="text-sm">
            <span className="font-medium">{move.course}</span>
            {move.courseName && <span> — {move.courseName}</span>}
            <span>
              : {move.fromClass} → {move.toClass}
            </span>
          </div>
        ))}
        {exchange.message && <p className="pt-2">{exchange.message}</p>}
      </div>
    </CardContent>
  </Card>
)
