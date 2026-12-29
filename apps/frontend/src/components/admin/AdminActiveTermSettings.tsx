'use client'

import { useEffect, useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import { CalendarSearch, Check, TriangleAlert } from 'lucide-react'
import { Button } from '../ui/new/button'
import { Input } from '../ui/new/input'
import { Radio } from '../ui/new/radio'
import { Spinner } from '../ui/new/spinner'
import { toast } from '../ui/new/toaster'
import configService from '../../api/services/configService'
import type { TermScheduleCheckResult } from '../../api/services/configService'
import { formatSchoolYear } from '../../utils'
import { cn } from '../../lib/utils'
import type { ActiveTerm } from '../../@types'

const MIN_YEAR = 2000
const MAX_YEAR = 2100

/**
 * Calendar-derived term shown only as a reminder. The app never uses this to
 * switch: the stored active term is the single source of truth.
 */
const calendarSuggestedTerm = (now: Date): ActiveTerm => {
  const month = now.getMonth() + 1
  const year = now.getFullYear()

  if (month >= 9) return { year, semester: 1 }
  if (month === 1) return { year: year - 1, semester: 1 }
  return { year: year - 1, semester: 2 }
}

const termLabel = (term: ActiveTerm) => `${formatSchoolYear(term.year)}, ${term.semester}º semestre`

const describeScheduleCheck = (result: TermScheduleCheckResult) => {
  if (result.total === 0) return 'Sem horários publicados.'

  const parts = [`${result.withSchedule}/${result.total} com horário`]
  if (result.withoutSchedule > 0) parts.push(`${result.withoutSchedule} sem horário`)
  if (result.failed > 0) parts.push(`${result.failed} falharam`)
  return parts.join(', ')
}

type ScheduleCheckState = {
  key: string
  result?: TermScheduleCheckResult
  error?: string
}

export const AdminActiveTermSettings = () => {
  const { data, error, isLoading, mutate } = useSWR('v1/admin/config/term', () => configService.getAdminTerm(), {
    shouldRetryOnError: false,
  })
  const { mutate: globalMutate } = useSWRConfig()

  const [yearInput, setYearInput] = useState('')
  const [semester, setSemester] = useState<1 | 2>(1)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [checkingSchedules, setCheckingSchedules] = useState(false)
  const [scheduleCheck, setScheduleCheck] = useState<ScheduleCheckState | null>(null)

  const activeTerm = data?.activeTerm

  useEffect(() => {
    if (!activeTerm) return
    setYearInput(String(activeTerm.year))
    setSemester(activeTerm.semester)
  }, [activeTerm?.year, activeTerm?.semester])

  const suggestedTerm = calendarSuggestedTerm(new Date())
  const mismatch =
    activeTerm && (activeTerm.year !== suggestedTerm.year || activeTerm.semester !== suggestedTerm.semester)

  const parsedYear = Number(yearInput)
  const isYearValid = Number.isInteger(parsedYear) && parsedYear >= MIN_YEAR && parsedYear <= MAX_YEAR
  const selectionKey = isYearValid ? `${parsedYear}:${semester}` : null
  const isActiveSelection =
    activeTerm !== undefined && parsedYear === activeTerm.year && semester === activeTerm.semester

  const previewKey =
    isYearValid && activeTerm && !isActiveSelection ? (['v1/admin/config/term', parsedYear, semester] as const) : null

  const {
    data: previewData,
    error: previewError,
    isLoading: isPreviewLoading,
  } = useSWR(
    previewKey,
    ([, year, selectedSemester]: readonly [string, number, 1 | 2]) =>
      configService.getAdminTerm({ year, semester: selectedSemester }),
    { shouldRetryOnError: false },
  )

  const previewCatalog = isActiveSelection ? data?.catalog : previewData?.catalog
  const currentScheduleCheck = scheduleCheck?.key === selectionKey ? scheduleCheck : null
  const checkResult = currentScheduleCheck?.result
  const checkComplete =
    checkResult !== undefined &&
    checkResult.total > 0 &&
    checkResult.withSchedule === checkResult.total &&
    checkResult.failed === 0
  const canSave = currentScheduleCheck !== null

  const handleCheckSchedules = async () => {
    if (!isYearValid || checkingSchedules) return

    const key = `${parsedYear}:${semester}`
    setCheckingSchedules(true)
    setScheduleCheck(null)
    try {
      const result = await configService.checkTermSchedules({ year: parsedYear, semester })
      setScheduleCheck({ key, result })
    } catch (caughtError) {
      setScheduleCheck({
        key,
        error: caughtError instanceof Error ? caughtError.message : 'Erro de rede ao verificar os horários no Sigarra.',
      })
    } finally {
      setCheckingSchedules(false)
    }
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return

    if (!isYearValid) {
      setFormError(`O ano letivo tem de ser um número inteiro entre ${MIN_YEAR} e ${MAX_YEAR}.`)
      return
    }

    setSaving(true)
    setFormError(null)
    try {
      const updated = await configService.setAdminTerm({ year: parsedYear, semester })
      await Promise.all([mutate(), globalMutate('v1/config', updated, { revalidate: false })])
      toast({
        title: `Semestre ativo: ${termLabel(updated.activeTerm)}`,
        variant: 'positive',
      })
    } catch (caughtError) {
      setFormError(caughtError instanceof Error ? caughtError.message : 'Erro de rede ao alterar o semestre ativo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      {isLoading && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner size="sm" /> A carregar o semestre ativo...
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error"
        >
          <span>{error instanceof Error ? error.message : 'Não foi possível carregar o semestre ativo.'}</span>
          <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={() => mutate()}>
            Tentar novamente
          </Button>
        </div>
      )}

      {data && activeTerm && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-4 py-3">
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-semibold tracking-tight">{formatSchoolYear(activeTerm.year)}</span>
              <span className="text-sm text-muted-foreground">{activeTerm.semester}º semestre</span>
            </div>
            {mismatch ? (
              <span role="status" className="flex items-center gap-1.5 text-xs font-medium text-warning">
                <TriangleAlert size={14} />
                O calendário sugere {termLabel(suggestedTerm)}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">Calendário: {termLabel(suggestedTerm)}</span>
            )}
          </div>

          <form
            onSubmit={handleSubmit}
            className="divide-y divide-border overflow-hidden rounded-xl border border-border"
          >
            <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-end sm:gap-x-6">
              <div className="flex w-full shrink-0 flex-col gap-1.5 sm:w-36">
                <label htmlFor="active-term-year" className="text-sm font-medium">
                  Ano letivo
                </label>
                <Input
                  id="active-term-year"
                  type="number"
                  inputMode="numeric"
                  enterKeyHint="done"
                  min={MIN_YEAR}
                  max={MAX_YEAR}
                  value={yearInput}
                  onChange={(event) => setYearInput(event.target.value)}
                  disabled={saving}
                />
              </div>

              <fieldset className="min-w-0 flex-1 border-0 p-0">
                <legend className="mb-1.5 text-sm font-medium">Semestre</legend>
                <div className="flex min-h-10 flex-wrap items-center gap-x-5 gap-y-2">
                  {([1, 2] as const).map((value) => (
                    <label
                      key={value}
                      className="flex min-h-10 cursor-pointer touch-manipulation items-center gap-2 pr-2 text-sm select-none"
                    >
                      <Radio
                        name="active-term-semester"
                        value={value}
                        checked={semester === value}
                        onChange={() => setSemester(value)}
                        disabled={saving}
                      />
                      {value}º semestre
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>

            <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
                <div aria-live="polite" className="flex min-h-5 items-center gap-2">
                  {isPreviewLoading && previewKey ? (
                    <>
                      <Spinner size="sm" />
                      <span className="text-muted-foreground">A verificar o catálogo...</span>
                    </>
                  ) : previewError && previewKey ? (
                    <span className="text-error">Não foi possível carregar o catálogo para este semestre.</span>
                  ) : previewCatalog ? (
                    previewCatalog.occurrences === 0 ? (
                      <span className="text-warning">Sem ocorrências no catálogo.</span>
                    ) : (
                      <span className="flex flex-col text-muted-foreground sm:flex-row sm:flex-wrap">
                        <span>
                          {previewCatalog.courses} {previewCatalog.courses === 1 ? 'curso' : 'cursos'},{' '}
                          {previewCatalog.occurrences} ocorrências
                        </span>
                        <span className="sm:ml-1">({previewCatalog.classesSynced} com turmas)</span>
                      </span>
                    )
                  ) : null}
                </div>
                <div
                  role="status"
                  aria-live="polite"
                  className={cn(
                    'flex min-h-10 items-center',
                    currentScheduleCheck?.error
                      ? 'text-error'
                      : checkComplete
                        ? 'text-success'
                        : checkResult
                          ? 'text-warning'
                          : 'text-muted-foreground',
                  )}
                >
                  {currentScheduleCheck?.error
                    ? currentScheduleCheck.error
                    : checkResult
                      ? describeScheduleCheck(checkResult)
                      : 'Testa os horários antes de guardar.'}
                </div>
                {formError && (
                  <div role="alert" className="text-error">
                    {formError}
                  </div>
                )}
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  onClick={() => void handleCheckSchedules()}
                  isLoading={checkingSchedules}
                  disabled={!isYearValid || checkingSchedules || saving}
                >
                  <CalendarSearch size={16} />
                  Testar horários
                </Button>
                <Button type="submit" className="w-full sm:w-auto" isLoading={saving} disabled={saving || !canSave}>
                  <Check size={16} />
                  Guardar
                </Button>
              </div>
            </div>
          </form>
        </>
      )}
    </div>
  )
}
