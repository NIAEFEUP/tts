import { BarLoader } from 'react-spinners'
import useAdminExchanges from '../../../hooks/admin/useAdminExchanges'
import { SingleStudentExchangeCard } from './cards/SingleStudentExchangeCard'
import RequestFiltersContext from '../../../contexts/admin/RequestFiltersContext'
import { useContext, useEffect } from 'react'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'

export const SingleStudentExchanges = () => {
  const filterContext = useContext(RequestFiltersContext)
  const { currPage, setTotalPages, itemsPerPage } = useContext(AdminPaginationContext)
  const { exchanges, loading, error, totalPages, hasData, mutate, isValidating } = useAdminExchanges({
    type: 'URGENT',
    filters: filterContext,
    page: currPage,
    pageSize: itemsPerPage,
  })

  useEffect(() => {
    if (totalPages !== null) setTotalPages(totalPages)
    // On failure there is no page count: clear the shared one so the previous tab's pages don't stay clickable
    else if (error) setTotalPages(0)
  }, [totalPages, error, setTotalPages])

  return (
    <>
      {loading && <BarLoader className="w-full" />}

      {error && (!hasData || exchanges.length === 0) && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{error.message || 'Erro ao carregar os pedidos.'}</span>
          <button
            className="underline disabled:cursor-not-allowed disabled:opacity-60"
            onClick={() => void mutate()}
            disabled={isValidating}
          >
            {isValidating ? 'A tentar…' : 'Tentar novamente'}
          </button>
        </div>
      )}

      {!loading && !error && exchanges.length === 0 && <h2>Nenhum pedido encontrado de momento</h2>}

      {exchanges.map((exchange) => (
        <SingleStudentExchangeCard key={`single-student-${exchange.id}`} exchange={exchange} />
      ))}
    </>
  )
}
