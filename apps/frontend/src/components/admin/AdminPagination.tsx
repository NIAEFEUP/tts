import { useContext, useEffect } from 'react'
import { Pagination, usePagination } from '../../components/ui/new/pagination'
import AdminPaginationContext from '../../contexts/admin/AdminPaginationContext'

export const AdminPagination = () => {
  const { currPage, setCurrPage, totalPages } = useContext(AdminPaginationContext)
  const touchTargetClass = '[--pagination-height:--spacing(10)] sm:[--pagination-height:--spacing(8)]'

  // A decision can shrink the filtered list below the current page (e.g. the
  // last TREATED row on page 2 moves out of the filter).
  useEffect(() => {
    if (totalPages > 0 && currPage > totalPages) setCurrPage(totalPages)
  }, [currPage, setCurrPage, totalPages])

  const items = usePagination({
    page: currPage,
    count: totalPages,
    siblingCount: 1,
    boundaryCount: 1,
  })

  const goToPage = (page: number) => {
    if (page >= 1 && page <= totalPages) {
      setCurrPage(page)
    }
  }

  return (
    <Pagination aria-label="Paginação">
      <Pagination.List className="w-full flex-wrap justify-center">
        <Pagination.Item>
          <Pagination.Previous
            aria-label="Página anterior"
            className={touchTargetClass}
            onClick={() => goToPage(currPage - 1)}
            disabled={currPage <= 1 || totalPages === 0}
          />
        </Pagination.Item>

        {items.map((item) =>
          item.type === 'page' ? (
            <Pagination.Item key={item.key}>
              <Pagination.Link
                isActive={item.selected}
                className={touchTargetClass}
                onClick={() => goToPage(item.value)}
              >
                {item.value}
              </Pagination.Link>
            </Pagination.Item>
          ) : (
            <Pagination.Item key={item.key}>
              <Pagination.Ellipsis />
            </Pagination.Item>
          ),
        )}

        <Pagination.Item>
          <Pagination.Next
            aria-label="Página seguinte"
            className={touchTargetClass}
            onClick={() => goToPage(currPage + 1)}
            disabled={currPage >= totalPages || totalPages === 0}
          />
        </Pagination.Item>
      </Pagination.List>
    </Pagination>
  )
}
