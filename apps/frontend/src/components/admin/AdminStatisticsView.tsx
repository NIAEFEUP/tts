import useAdminExchangeStatistics from '../../hooks/admin/useAdminExchangeStatistics'
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card'
import { PackageIcon, CheckIcon, XIcon, FileClockIcon } from 'lucide-react'
import { BarLoader } from 'react-spinners'

const StatCard = ({
  label,
  value,
  bgColor,
  icon,
}: {
  label: string
  value: number | string
  bgColor: string
  icon: React.ReactNode
}) => (
  <Card className="flex-1 min-w-[200px] shadow-md">
    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
      <CardTitle className="text-sm font-medium">{label}</CardTitle>
      <div className={`h-8 w-8 rounded-full flex items-center justify-center ${bgColor}`}>{icon}</div>
    </CardHeader>

    <CardContent>
      <div className="text-2xl font-bold">{value}</div>
    </CardContent>
  </Card>
)

export const AdminStatisticsView = () => {
  const { adminStatistics, error, loading, mutate, isValidating } = useAdminExchangeStatistics()

  const totalPedidos = adminStatistics?.total ?? 'N/A'
  const aceites = adminStatistics?.byAdminState.TREATED ?? 'N/A'
  const recusados = adminStatistics?.byAdminState.REJECTED ?? 'N/A'
  const pendentes = adminStatistics?.pending ?? 'N/A'

  if (error) {
    return (
      <div className="p-4">
        <h1 className="text-3xl font-bold mb-6">Estatísticas Administrativas</h1>
        <div className="flex items-center justify-between gap-3 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{error.message || 'Erro ao carregar estatísticas.'}</span>
          <button
            className="underline disabled:cursor-not-allowed disabled:opacity-60"
            onClick={() => void mutate()}
            disabled={isValidating}
          >
            {isValidating ? 'A tentar…' : 'Tentar novamente'}
          </button>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="p-4">
        <h1 className="text-3xl font-bold mb-6">Estatísticas Administrativas</h1>
        <BarLoader className="w-full" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-y-8 p-4">
      <h1 className="text-3xl font-bold">Estatísticas Administrativas</h1>

      <div className="text-base text-muted-foreground">
        <p>Visão geral dos pedidos de troca</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard
          label="Total de Pedidos"
          value={totalPedidos}
          bgColor="bg-blue-100"
          icon={<PackageIcon className="w-5 h-5 text-blue-600" />}
        />
        <StatCard
          label="Aceites"
          value={aceites}
          bgColor="bg-green-100"
          icon={<CheckIcon className="w-5 h-5 text-green-600" />}
        />
        <StatCard
          label="Recusados"
          value={recusados}
          bgColor="bg-red-100"
          icon={<XIcon className="w-5 h-5 text-red-600" />}
        />
        <StatCard
          label="Pendentes"
          value={pendentes}
          bgColor="bg-yellow-100"
          icon={<FileClockIcon className="w-5 h-5 text-yellow-600" />}
        />
      </div>

      <Card className="rounded-2xl shadow-md">
        <CardHeader>
          <CardTitle className="text-xl">Pedidos por tipo</CardTitle>
        </CardHeader>
        <CardContent>
          {adminStatistics ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <p className="text-sm text-muted-foreground">Trocas entre estudantes</p>
                <p className="text-2xl font-semibold">{adminStatistics.byType.DIRECT}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Trocas urgentes</p>
                <p className="text-2xl font-semibold">{adminStatistics.byType.URGENT}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Marketplace</p>
                <p className="text-2xl font-semibold">{adminStatistics.byType.MARKETPLACE}</p>
              </div>
            </div>
          ) : (
            <p className="text-gray-600">A carregar…</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default function AdminStatisticsPage() {
  return <AdminStatisticsView />
}
