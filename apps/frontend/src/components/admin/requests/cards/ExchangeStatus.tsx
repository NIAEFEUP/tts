import type { AdminExchangeView } from '../../../../api/services/adminExchangeView'
import { Badge } from '../../../ui/new/badge'

type LegacyStatus = {
  admin_state: string
}

type Props = {
  exchange: AdminExchangeView | LegacyStatus
}

type ExchangeStatusProperty = {
  message: string
  variant: 'success' | 'error' | 'warning' | 'info' | 'neutral'
}

const normalizeState = (state: string) => state.toLowerCase().replace(/_/g, '-')

const fromAdminState = (state: string | null | undefined): ExchangeStatusProperty | null => {
  switch (state ? normalizeState(state) : null) {
    case 'accepted':
    case 'treated':
      return { message: 'Aceite', variant: 'success' }
    case 'rejected':
      return { message: 'Rejeitado', variant: 'error' }
    case 'untreated':
      return { message: 'Não tratado', variant: 'warning' }
    case 'awaiting-information':
      return { message: 'A aguardar informação', variant: 'info' }
    case 'partially-treated':
      return { message: 'Parcialmente tratado', variant: 'info' }
    case 'partially-accepted':
      return { message: 'Parcialmente aceite', variant: 'warning' }
    case 'cancelled':
      return { message: 'Cancelado', variant: 'neutral' }
    default:
      return null
  }
}

const fromOfferStatus = (status: string | undefined): ExchangeStatusProperty | null => {
  switch (status) {
    case 'OPEN':
      return { message: 'Em aberto', variant: 'info' }
    case 'MATCHED':
      return { message: 'Emparelhado', variant: 'neutral' }
    case 'CANCELLED':
      return { message: 'Cancelado', variant: 'neutral' }
    case 'EXPIRED':
      return { message: 'Expirado', variant: 'neutral' }
    default:
      return null
  }
}

const exchangeStatusProperties = (exchange: AdminExchangeView | LegacyStatus): ExchangeStatusProperty => {
  if ('admin_state' in exchange) {
    return fromAdminState(exchange.admin_state) ?? { message: exchange.admin_state, variant: 'neutral' }
  }

  const adminStatus = fromAdminState(exchange.adminState)
  const isFinalAdminState = exchange.adminState === 'TREATED' || exchange.adminState === 'REJECTED'
  if (adminStatus && isFinalAdminState) return adminStatus
  if (exchange.cycleStatus === 'CANCELLED' || exchange.status === 'CANCELLED') {
    return { message: 'Cancelado', variant: 'neutral' }
  }
  if (adminStatus) return adminStatus

  return fromOfferStatus(exchange.status) ?? { message: exchange.status, variant: 'neutral' }
}

export const ExchangeStatus = ({ exchange }: Props) => {
  const status = exchangeStatusProperties(exchange)

  return (
    <Badge variant={status.variant} size="md">
      {status.message}
    </Badge>
  )
}
