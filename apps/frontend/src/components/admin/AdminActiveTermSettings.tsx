'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { Calendar as CalendarIcon } from 'lucide-react'
import { Button } from '../ui/new/button'
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card'
import { Input } from '../ui/new/input'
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
  if (result.total === 0) return 'Sem ocorrências no catálogo para este semestre.'

  const parts = [`${result.withSchedule} de ${result.total} ocorrências com horário publicado`]
  if (result.withoutSchedule > 0) parts.push(`${result.withoutSchedule} sem horário`)
  if (result.failed > 0) parts.push(`${result.failed} falharam`)
  return parts.join('; ')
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
      await mutate()
      toast({
        title: 'Semestre ativo atualizado.',
        description: `A aplicação está agora a servir ${termLabel(updated.activeTerm)}.`,
        variant: 'positive',
      })
    } catch (caughtError) {
      setFormError(caughtError instanceof Error ? caughtError.message : 'Erro de rede ao alterar o semestre ativo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold">Semestre ativo</h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          Define o ano letivo e o semestre que a aplicação e a sincronização de horários usam. A mudança tem efeito
          imediato, sem novo deploy.
        </p>
      </div>

      <Card className="rounded-2xl shadow-md">
        <CardHeader>
          <CardTitle className="text-xl">Estado atual</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {isLoading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner size="sm" /> A carregar o semestre ativo...
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
              {error instanceof Error ? error.message : 'Não foi possível carregar o semestre ativo.'}
              <Button variant="outline" size="sm" className="ml-2" onClick={() => mutate()}>
                Tentar novamente
              </Button>
            </div>
          )}

          {data && activeTerm && (
            <>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                <div className="min-w-0">
                  <div className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                    Semestre ativo
                  </div>
                  <div className="mt-1 text-2xl font-semibold tracking-tight">{termLabel(activeTerm)}</div>
                </div>
                <div className="min-w-0 sm:shrink-0 sm:text-right">
                  <div className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                    Calendário sugere
                  </div>
                  <div className={cn('mt-1 text-sm font-medium', mismatch ? 'text-warning' : 'text-muted-foreground')}>
                    {termLabel(suggestedTerm)}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">Apenas indicação, não altera sozinho.</div>
                </div>
              </div>

              <div className="h-px bg-border" />

              <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <div className="flex items-end gap-3">
                  <div className="flex w-24 shrink-0 flex-col gap-1.5 sm:w-36">
                    <label htmlFor="active-term-year" className="text-sm font-medium">
                      Ano letivo
                    </label>
                    <Input
                      id="active-term-year"
                      type="number"
                      inputMode="numeric"
                      min={MIN_YEAR}
                      max={MAX_YEAR}
                      value={yearInput}
                      onChange={(event) => setYearInput(event.target.value)}
                      disabled={saving}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-sm font-medium">Semestre</span>
                    <div className="flex gap-2">
                      {([1, 2] as const).map((value) => (
                        <Button
                          key={value}
                          type="button"
                          variant={semester === value ? 'primary' : 'outline'}
                          onClick={() => setSemester(value)}
                          disabled={saving}
                          aria-label={`${value}º semestre`}
                        >
                          {value}º<span className="hidden sm:inline"> semestre</span>
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                <div
                  aria-live="polite"
                  className={cn(
                    'flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2 text-sm',
                    previewCatalog?.occurrences === 0
                      ? 'border-warning/30 bg-warning/10'
                      : 'border-border bg-background-secondary',
                  )}
                >
                  {!isYearValid ? (
                    <span className="text-muted-foreground">Indica um ano letivo válido para ver o catálogo.</span>
                  ) : isPreviewLoading && previewKey ? (
                    <>
                      <Spinner size="sm" />
                      <span className="text-muted-foreground">A verificar o catálogo...</span>
                    </>
                  ) : previewError && previewKey ? (
                    <span className="text-error">Não foi possível carregar o catálogo para este semestre.</span>
                  ) : previewCatalog ? (
                    previewCatalog.occurrences === 0 ? (
                      <span className="text-warning">
                        Sem ocorrências no catálogo para {termLabel(previewCatalog)}.
                      </span>
                    ) : (
                      <span>
                        Catálogo para <strong className="font-semibold">{termLabel(previewCatalog)}</strong>:{' '}
                        {previewCatalog.courses} {previewCatalog.courses === 1 ? 'curso' : 'cursos'},{' '}
                        {previewCatalog.occurrences} ocorrências
                      </span>
                    )
                  ) : null}
                </div>

                <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium">Horários publicados no Sigarra</div>
                      <p className="text-xs text-muted-foreground">
                        Consulta o calendário de cada ocorrência no Sigarra, o mesmo endpoint usado no planner. O
                        planner mostra as turmas já guardadas na base de dados, que podem existir mesmo sem este teste
                        as encontrar no Sigarra.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleCheckSchedules()}
                      isLoading={checkingSchedules}
                      disabled={!isYearValid || checkingSchedules || previewCatalog?.occurrences === 0}
                    >
                      Testar horários
                    </Button>
                  </div>
                  <div
                    role="status"
                    aria-live="polite"
                    className={cn(
                      'flex min-h-10 items-center text-sm',
                      currentScheduleCheck?.error
                        ? 'text-error'
                        : checkComplete
                          ? 'text-success'
                          : checkResult
                            ? 'text-warning'
                            : 'text-muted-foreground',
                    )}
                  >
                    {!isYearValid
                      ? 'Indica um ano letivo válido para testar os horários.'
                      : currentScheduleCheck?.error
                        ? currentScheduleCheck.error
                        : checkResult
                          ? describeScheduleCheck(checkResult)
                          : 'Ainda não testado para este semestre.'}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div role="alert" className="min-h-5 flex-1 text-sm text-error">
                    {formError}
                  </div>
                  <Button type="submit" isLoading={saving} disabled={saving}>
                    <CalendarIcon size={16} />
                    Guardar semestre ativo
                  </Button>
                </div>
              </form>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
