import { BarLoader } from 'react-spinners'
import useStudentEnrollments from '../../../hooks/admin/useStudentEnrollments'
import { StudentEnrollmentCard } from './cards/StudentEnrollmentCard'
import RequestFiltersContext from '../../../contexts/admin/RequestFiltersContext'
import { useContext, useEffect } from 'react'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'

export const StudentEnrollments = () => {
  const filterContext = useContext(RequestFiltersContext)

  const { currPage, setTotalPages, itemsPerPage } = useContext(AdminPaginationContext)
  const { enrollments, loading, error, totalPages, mutate } = useStudentEnrollments(
    filterContext,
    currPage,
    itemsPerPage,
  )

  useEffect(() => {
    if (totalPages !== null) setTotalPages(totalPages)
  }, [totalPages, setTotalPages])

  return (
    <>
      {loading && <BarLoader className="w-full" />}

      {error && !enrollments?.length && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{error.message || 'Erro ao carregar os pedidos.'}</span>
          <button className="underline" onClick={() => void mutate()}>
            Tentar novamente
          </button>
        </div>
      )}

      {!loading && !error && enrollments?.length === 0 && <h2>Nenhuma inscrição encontrada de momento</h2>}

      {enrollments?.map((enrollment) => (
        <StudentEnrollmentCard key={`student-enrollment-${enrollment.id}`} enrollment={enrollment} />
      ))}
    </>
  )
}
