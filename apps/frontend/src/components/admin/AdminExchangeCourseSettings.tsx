'use client'

import { Card, CardContent, CardHeader, CardTitle } from '../ui/card'
import { Button } from '../ui/new/button'
import { Spinner } from '../ui/new/spinner'
import { useEffect, useState } from 'react'
import { PlusIcon } from 'lucide-react'
import useAdminCourses from '../../hooks/admin/useAdminCourses'
import useCoursePeriods from '../../hooks/admin/useCoursePeriods'
import adminService from '../../api/services/adminService'
import { ExchangePeriodForm } from './AdminExchangePeriodForm'
import { ExchangePeriodTable } from './AdminExchangePeriodTable'

export const AdminExchangeCourseSettings = () => {
  const { courses, error: coursesError, loading: coursesLoading, mutate: retryCourses } = useAdminCourses()
  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null)
  const selectedCourseDetails = courses.find((course) => course.id === selectedCourseId) ?? courses[0] ?? null
  const selectedCourse = selectedCourseDetails?.id ?? null
  const {
    data: periods = [],
    error: periodsError,
    isLoading: periodsLoading,
    mutate,
  } = useCoursePeriods(selectedCourse)

  const [addingPeriod, setAddingPeriod] = useState<boolean>(false)
  const [startDate, setStartDate] = useState<Date>()
  const [endDate, setEndDate] = useState<Date>()
  const [isLoading, setIsLoading] = useState<boolean>(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    // An in-flight or failed request is not an empty scope: keep the current
    // selection until a successful response tells us what is actually in scope.
    if (coursesLoading || coursesError || courses.length > 0) return

    setAddingPeriod(false)
    setStartDate(undefined)
    setEndDate(undefined)
  }, [courses.length, coursesError, coursesLoading])

  useEffect(() => {
    if (!addingPeriod) {
      setErrorMessage(null)
    }
  }, [addingPeriod])

  const handleAddPeriod = async (e) => {
    e.preventDefault()
    if (!startDate || !endDate || !selectedCourse) return
    try {
      setIsLoading(true)
      setErrorMessage(null)
      await adminService.createCoursePeriod(selectedCourse, { startsAt: startDate, endsAt: endDate })
      setAddingPeriod(false)
      setStartDate(undefined)
      setEndDate(undefined)
      mutate()
    } catch (error) {
      console.error('Failed to add exchange period:', error)
      setErrorMessage(error instanceof Error ? error.message : 'Erro de rede ao adicionar o período.')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex flex-col gap-y-8 p-4">
      <div className="text-base text-muted-foreground">
        <p>Configure os períodos de troca dos cursos responsáveis.</p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card className="col-span-2 rounded-2xl shadow-md">
          <CardHeader>
            <div className="flex flex-row justify-between items-center">
              <div>
                <CardTitle className="text-xl">Períodos de troca ativos</CardTitle>
                {selectedCourseDetails && <p className="text-sm text-muted-foreground">{selectedCourseDetails.name}</p>}
              </div>
              <Button
                onClick={() => {
                  setAddingPeriod((prev) => {
                    if (prev) setErrorMessage(null)
                    return !prev
                  })
                }}
                disabled={selectedCourse === null}
                size="md"
                square
                className="hover:bg-accent/90"
              >
                <PlusIcon size="18" />
              </Button>
            </div>
          </CardHeader>

          <CardContent>
            {errorMessage && (
              <div className="text-sm text-red-600 px-2 py-1 rounded-md bg-red-100 border border-red-300 mb-4">
                {errorMessage}
              </div>
            )}
            {addingPeriod && (
              <ExchangePeriodForm
                startDate={startDate}
                endDate={endDate}
                setStartDate={setStartDate}
                setEndDate={setEndDate}
                isLoading={isLoading}
                onSubmit={handleAddPeriod}
              />
            )}
            <ExchangePeriodTable
              periods={periods}
              isLoading={isLoading}
              isLoadingPeriods={coursesLoading || periodsLoading}
              loadError={
                coursesError ? 'Erro ao carregar os cursos.' : periodsError ? 'Erro ao carregar os períodos.' : null
              }
              onRetry={() => (coursesError ? retryCourses() : mutate())}
            />
          </CardContent>
        </Card>

        <Card className="min-w-0 rounded-2xl shadow-md">
          <CardHeader>
            <CardTitle className="text-lg">Cursos responsáveis</CardTitle>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-2">
            {coursesLoading && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" /> A carregar cursos…
              </p>
            )}
            {coursesError && <p className="text-sm text-red-600">Erro ao carregar os cursos.</p>}
            {!coursesLoading && !coursesError && courses.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum curso disponível.</p>
            )}
            {courses.map((course) => (
              <Button
                key={course.id}
                variant={selectedCourse === course.id ? 'primary' : 'ghost'}
                className="w-full min-w-0 justify-start overflow-hidden"
                title={course.name}
                onClick={() => setSelectedCourseId(course.id)}
              >
                <span className="truncate">{course.acronym}</span>
              </Button>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
