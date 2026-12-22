import { Dispatch, SetStateAction, useState } from 'react'
import { Tabs } from '../ui/new/tabs'
import { MultipleStudentExchanges } from './requests/MultipleStudentExchanges'
import { RequestFilters } from './requests/RequestFilters'
import { SingleStudentExchanges } from './requests/SingleStudentExchanges'
import { StudentEnrollments } from './requests/StudentEnrollments'
import { AdminRequestState } from '../../contexts/admin/RequestFiltersContext'
import RequestFiltersContext from '../../contexts/admin/RequestFiltersContext'
import { AdminPagination } from './AdminPagination'
import AdminPaginationContext from '../../contexts/admin/AdminPaginationContext'
import { AdminMarketplaceExchanges } from './requests/AdminMarketplaceExchanges'

export const AdminMainContent = () => {
  const [activeCourse, setActiveCourse] = useState<number | undefined>(undefined)
  const [activeCurricularYear, setActiveCurricularYear] = useState<number | undefined>(undefined)
  // Start with no state filter: unclaimed OPEN offers have no admin state yet
  // and would otherwise be hidden from the default view.
  const [activeStates, setActiveStates] = useState<Array<AdminRequestState>>([])

  const [currPage, setCurrPage] = useState<number>(1)
  const [totalPages, setTotalPages] = useState<number>(1)
  // Brought in from the main branch
  const [itemsPerPage, setItemsPerPage] = useState<number>(10)

  const handleSetActiveCourse: Dispatch<SetStateAction<number | undefined>> = (value) => {
    setActiveCourse(value)
    setCurrPage(1)
  }
  const handleSetActiveCurricularYear: Dispatch<SetStateAction<number | undefined>> = (value) => {
    setActiveCurricularYear(value)
    setCurrPage(1)
  }
  const handleSetActiveStates: Dispatch<SetStateAction<Array<AdminRequestState>>> = (value) => {
    setActiveStates(value)
    setCurrPage(1)
  }

  return (
    <AdminPaginationContext.Provider
      value={{
        currPage,
        setCurrPage,
        totalPages,
        setTotalPages,
        itemsPerPage, // Added from main
        setItemsPerPage, // Added from main
      }}
    >
      <RequestFiltersContext.Provider
        value={{
          activeCourse: activeCourse,
          setActiveCourse: handleSetActiveCourse,
          activeCurricularYear: activeCurricularYear,
          setActiveCurricularYear: handleSetActiveCurricularYear,
          activeStates: activeStates,
          setActiveStates: handleSetActiveStates,
        }}
      >
        <div className="flex flex-col gap-y-4 p-4">
          <div className="flex justify-between">
            <h1 className="text-3xl font-bold">Pedidos</h1>
            <RequestFilters />
          </div>

          {/* Kept your new Tabs component structure */}
          <Tabs onChange={() => setCurrPage(1)}>
            <Tabs.Items className="w-full">
              <Tabs.Item className="flex-1">Trocas entre estudantes</Tabs.Item>
              <Tabs.Item className="flex-1">Trocas urgentes</Tabs.Item>
              <Tabs.Item className="flex-1">Inscrições</Tabs.Item>
              <Tabs.Item className="flex-1">Trocas individuais</Tabs.Item>
            </Tabs.Items>

            <Tabs.Panels>
              <Tabs.Panel>
                <MultipleStudentExchanges />
              </Tabs.Panel>
              <Tabs.Panel>
                <SingleStudentExchanges />
              </Tabs.Panel>
              <Tabs.Panel>
                <StudentEnrollments />
              </Tabs.Panel>
              <Tabs.Panel>
                <AdminMarketplaceExchanges />
              </Tabs.Panel>
            </Tabs.Panels>

            <div className="mt-8">
              <AdminPagination />
            </div>
          </Tabs>
        </div>
      </RequestFiltersContext.Provider>
    </AdminPaginationContext.Provider>
  )
}
