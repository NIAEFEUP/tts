import { BarLoader } from 'react-spinners'
import useAdminExchanges from '../../../hooks/admin/useAdminExchanges'
import { SingleStudentExchangeCard } from './cards/SingleStudentExchangeCard'
import RequestFiltersContext from '../../../contexts/admin/RequestFiltersContext'
import { useContext, useEffect } from 'react'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'
import { AdminErrorBanner } from '../AdminErrorBanner'

export const SingleStudentExchanges = () => {
  const filterContext = useContext(RequestFiltersContext)
  const { currPage, setTotalPages, itemsPerPage } = useContext(AdminPaginationContext)
  const { exchanges, loading, error, totalPages, mutate, isValidating } = useAdminExchanges({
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

      {error && (
        <AdminErrorBanner
          message={error.message || 'Erro ao carregar os pedidos.'}
          onRetry={mutate}
          retrying={isValidating}
        />
      )}

      {!loading && !error && exchanges.length === 0 && <h2>Nenhum pedido encontrado de momento</h2>}

      {exchanges.map((exchange) => (
        <SingleStudentExchangeCard key={`single-student-${exchange.id}`} exchange={exchange} />
      ))}
    </>
  )
}
