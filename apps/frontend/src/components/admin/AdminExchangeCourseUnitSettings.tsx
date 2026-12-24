'use client'

import { Card, CardContent, CardHeader, CardTitle } from '../ui/card'
import { Button } from '../ui/new/button'
import { Spinner } from '../ui/new/spinner'
import { useEffect, useState } from 'react'
import { PlusIcon } from 'lucide-react'
import useAdminOccurrences from '../../hooks/admin/useAdminOccurrences'
import useOccurrencePeriods from '../../hooks/admin/useOccurrencePeriods'
import adminService from '../../api/services/adminService'
import { AdminExchangePeriodDeleteConfirmation } from './AdminExchangePeriodDeleteConfirmation'
import { ExchangePeriodForm } from './AdminExchangePeriodForm'
import { ExchangePeriodTable } from './AdminExchangePeriodTable'

export const AdminExchangeCourseUnitSettings = () => {
  const {
    occurrences,
    error: occurrencesError,
    loading: occurrencesLoading,
    mutate: retryOccurrences,
  } = useAdminOccurrences()
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const keyOf = (o: { id: number; year: number }) => `${o.id}:${o.year}`
  const selectedOccurrence = occurrences.find((o) => keyOf(o) === selectedKey) ?? occurrences[0] ?? null
  const {
    data: periods = [],
    error: periodsError,
    isLoading: periodsLoading,
    mutate,
  } = useOccurrencePeriods(selectedOccurrence)

  const [addingPeriod, setAddingPeriod] = useState<boolean>(false)
  const [startDate, setStartDate] = useState<Date>()
  const [endDate, setEndDate] = useState<Date>()
  const [isLoading, setIsLoading] = useState<boolean>(false)

  const [editingPeriodId, setEditingPeriodId] = useState<string | null>(null)
  const [editingStartDate, setEditingStartDate] = useState<Date | undefined>(undefined)
  const [editingEndDate, setEditingEndDate] = useState<Date | undefined>(undefined)

  const [deleteDialogOpen, setDeleteDialogOpen] = useState<boolean>(false)
  const [periodToDelete, setPeriodToDelete] = useState<string | null>(null)

  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    // An in-flight or failed request is not an empty scope: keep the current
    // selection until a successful response tells us what is actually in scope.
    if (occurrencesLoading || occurrencesError || occurrences.length > 0) return

    setAddingPeriod(false)
    setStartDate(undefined)
    setEndDate(undefined)
    setEditingPeriodId(null)
    setEditingStartDate(undefined)
    setEditingEndDate(undefined)
    setPeriodToDelete(null)
    setDeleteDialogOpen(false)
  }, [occurrences.length, occurrencesError, occurrencesLoading])

  const closeEdit = () => {
    setEditingPeriodId(null)
    setEditingStartDate(undefined)
    setEditingEndDate(undefined)
  }

  // Any successful load without the edited period leaves edit mode, otherwise no other row could be edited.
  useEffect(() => {
    if (periodsLoading || periodsError || editingPeriodId === null) return
    if (!periods.some((period) => period.id === editingPeriodId)) closeEdit()
  }, [periods, periodsLoading, periodsError, editingPeriodId])

  const handleAddPeriod = async (e) => {
    e.preventDefault()
    if (!startDate || !endDate || !selectedOccurrence) return
    try {
      setIsLoading(true)
      setErrorMessage(null)
      await adminService.createPeriod(selectedOccurrence, { startsAt: startDate, endsAt: endDate })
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

  const handleEditPeriod = async (e) => {
    e.preventDefault()
    if (!editingStartDate || !editingEndDate || editingPeriodId === null) return
    const period = periods.find((candidate) => candidate.id === editingPeriodId)
    try {
      setIsLoading(true)
      setErrorMessage(null)
      if (!period) {
        setErrorMessage('Este período de troca já não existe.')
        await mutate()
        return
      }
      await adminService.updatePeriod(period.occurrenceId, period.id, {
        startsAt: editingStartDate,
        endsAt: editingEndDate,
      })
      closeEdit()
      mutate()
    } catch (error) {
      console.error('Failed to update exchange period:', error)
      setErrorMessage(error instanceof Error ? error.message : 'Erro de rede ao atualizar o período.')
      await mutate()
    } finally {
      setIsLoading(false)
    }
  }

  const handleDeletePeriod = async (periodId: string) => {
    const period = periods.find((candidate) => candidate.id === periodId)
    try {
      setIsLoading(true)
      setErrorMessage(null)
      if (!period) {
        setErrorMessage('Este período de troca já não existe.')
        await mutate()
        return
      }
      await adminService.deletePeriod(period.occurrenceId, period.id)
      mutate()
    } catch (error) {
      console.error('Failed to delete exchange period:', error)
      setErrorMessage(error instanceof Error ? error.message : 'Erro de rede ao remover o período.')
      await mutate()
    } finally {
      setIsLoading(false)
    }
  }

  const confirmDelete = async () => {
    if (periodToDelete !== null) {
      await handleDeletePeriod(periodToDelete)
      setPeriodToDelete(null)
    }
    setDeleteDialogOpen(false)
  }

  const onEditChange = (periodId: string, newStartDate: Date, newEndDate: Date) => {
    if (editingPeriodId === null) {
      setEditingPeriodId(periodId)
    }
    setEditingStartDate(newStartDate)
    setEditingEndDate(newEndDate)
  }

  const onCancelEdit = () => {
    closeEdit()
    setErrorMessage(null)
  }

  const onDelete = (periodId: string) => {
    setPeriodToDelete(periodId)
    setDeleteDialogOpen(true)
  }

  return (
    <div className="flex flex-col gap-y-8 p-4">
      <div className="text-base text-muted-foreground">
        <p>Aqui podem ser definidas configurações para o período de trocas dos grupos de cadeiras responsáveis.</p>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card className="col-span-2 rounded-2xl shadow-md">
          <CardHeader>
            <div className="flex flex-row justify-between items-center">
              <div>
                <CardTitle className="text-xl">Períodos de troca ativos</CardTitle>
                {selectedOccurrence && <p className="text-sm text-muted-foreground">{selectedOccurrence.name}</p>}
              </div>
              <Button
                onClick={() => {
                  setAddingPeriod((prev) => {
                    if (prev) setErrorMessage(null)
                    return !prev
                  })
                  setEditingPeriodId(null)
                }}
                disabled={selectedOccurrence === null}
                size="md"
                square
                className="hover:bg-accent/90"
              >
                <PlusIcon className="h-5 w-5" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {errorMessage && <div className="text-sm text-red-600 px-2 py-1 mb-4">{errorMessage}</div>}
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
              editingPeriodId={editingPeriodId}
              editingStartDate={editingStartDate}
              editingEndDate={editingEndDate}
              isLoading={isLoading}
              isLoadingPeriods={occurrencesLoading || periodsLoading}
              loadError={
                occurrencesError
                  ? 'Erro ao carregar as cadeiras.'
                  : periodsError
                    ? 'Erro ao carregar os períodos.'
                    : null
              }
              onRetry={() => (occurrencesError ? retryOccurrences() : mutate())}
              onEditChange={onEditChange}
              onEditSubmit={handleEditPeriod}
              onCancelEdit={onCancelEdit}
              onDelete={onDelete}
            />
          </CardContent>
        </Card>
        <Card className="flex h-[40rem] min-w-0 flex-col rounded-2xl shadow-md">
          <CardHeader className="shrink-0">
            <CardTitle className="text-lg">Cadeiras responsáveis</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto">
            {occurrencesLoading && (
              <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" aria-hidden="true" /> A carregar cadeiras…
              </div>
            )}
            {occurrencesError && <p className="text-sm text-red-600">Erro ao carregar as cadeiras.</p>}
            {!occurrencesLoading && !occurrencesError && occurrences.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhuma cadeira disponível.</p>
            )}
            {occurrences.map((occurrence) => {
              const label = `${occurrence.acronym} · ${occurrence.courseAcronym ?? occurrence.courseId} · ${occurrence.year}`
              return (
                <Button
                  key={keyOf(occurrence)}
                  variant={selectedOccurrence === occurrence ? 'primary' : 'ghost'}
                  className="w-full min-w-0 justify-start overflow-hidden"
                  title={occurrence.name}
                  onClick={() => setSelectedKey(keyOf(occurrence))}
                >
                  <span className="truncate">{label}</span>
                </Button>
              )
            })}
          </CardContent>
        </Card>
      </div>
      <AdminExchangePeriodDeleteConfirmation
        open={deleteDialogOpen}
        isLoading={isLoading}
        onOpenChange={setDeleteDialogOpen}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
