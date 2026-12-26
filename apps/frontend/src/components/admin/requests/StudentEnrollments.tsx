import { BarLoader } from 'react-spinners'
import useStudentEnrollments from '../../../hooks/admin/useStudentEnrollments'
import { StudentEnrollmentCard } from './cards/StudentEnrollmentCard'
import RequestFiltersContext from '../../../contexts/admin/RequestFiltersContext'
import { useContext, useEffect } from 'react'
import AdminPaginationContext from '../../../contexts/admin/AdminPaginationContext'
import { AdminErrorBanner } from '../AdminErrorBanner'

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

      {/* Fixed copy: the legacy fetcher's error.message is a raw HTTP status and body, unlike adminService's readable messages */}
      {error && <AdminErrorBanner message="Erro ao carregar as inscrições." onRetry={mutate} retrying={isValidating} />}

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
