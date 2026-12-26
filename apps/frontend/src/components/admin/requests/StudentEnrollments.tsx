import { BarLoader } from 'react-spinners'
import useStudentEnrollments from '../../../hooks/admin/useStudentEnrollments'
import { StudentEnrollmentCard } from './cards/StudentEnrollmentCard'
import RequestFiltersContext from '../../../contexts/admin/RequestFiltersContext'
import { useContext, useEffect } from 'react'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'

export const StudentEnrollments = () => {
  const filterContext = useContext(RequestFiltersContext)

  const { currPage, setTotalPages, itemsPerPage } = useContext(AdminPaginationContext)
  const { enrollments, loading, error, totalPages, mutate, isValidating } = useStudentEnrollments(
    filterContext,
    currPage,
    itemsPerPage,
  )

  useEffect(() => {
    if (totalPages !== null) setTotalPages(totalPages)
    // On failure there is no page count: clear the shared one so the previous tab's pages don't stay clickable
    else if (error) setTotalPages(0)
  }, [totalPages, error, setTotalPages])

  return (
    <>
      {loading && <BarLoader className="w-full" />}

      {error && (!enrollments || enrollments.length === 0) && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>Erro ao carregar as inscrições.</span>
          <button
            className="underline disabled:cursor-not-allowed disabled:opacity-60"
            onClick={() => void mutate()}
            disabled={isValidating}
          >
            {isValidating ? 'A tentar…' : 'Tentar novamente'}
          </button>
        </div>
      )}

      {!loading && !error && (!enrollments || enrollments.length === 0) && (
        <h2>Nenhuma inscrição encontrada de momento</h2>
      )}

      {!loading &&
        enrollments?.map((enrollment) => (
          <StudentEnrollmentCard key={`student-enrollment-${enrollment.id}`} enrollment={enrollment} />
        ))}
    </>
  )
}
