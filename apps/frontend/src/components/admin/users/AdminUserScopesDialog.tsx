import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { Eraser, Trash2, X } from 'lucide-react'
import adminService, { type AdminUser, type CatalogCourseOccurrence } from '../../../api/services/adminService'
import catalogService from '../../../api/services/catalogService'
import useAdminUserScopes from '../../../hooks/admin/useAdminUserScopes'
import { invalidateAdminActivity } from '../../../hooks/admin/useAdminChanges'
import { Dialog } from '../../ui/new/dialog'
import { Button } from '../../ui/new/button'
import { Badge } from '../../ui/new/badge'
import { Spinner } from '../../ui/new/spinner'
import { Tabs } from '../../ui/new/tabs'
import { toast } from '../../ui/new/toaster'
import { ROLE_BADGE_TEXT_CLASSES, ROLE_BADGE_VARIANTS, ROLE_LABELS } from './userRoles'
import { CourseMenu, OccurrenceMenu } from './ScopePickers'

type Props = {
  user: AdminUser | null
  onClose: () => void
  onChanged?: () => Promise<unknown> | unknown
}

type DraftCourse = {
  id: number
  acronym: string
  name: string
  year?: number
}

type DraftOccurrence = {
  id: number
  year: number
  semester: number
  acronym: string
  name: string
}

const occurrenceKey = (occurrence: { id: number; year: number }) => `${occurrence.id}:${occurrence.year}`

const toDraftCourses = (scopes: { courses: Array<DraftCourse> }): DraftCourse[] =>
  scopes.courses.map((course) => ({
    id: course.id,
    acronym: course.acronym,
    name: course.name,
    year: course.year,
  }))

const toDraftOccurrences = (scopes: { occurrences: Array<DraftOccurrence> }): DraftOccurrence[] =>
  scopes.occurrences.map((occurrence) => ({
    id: occurrence.id,
    year: occurrence.year,
    semester: occurrence.semester,
    acronym: occurrence.acronym,
    name: occurrence.name,
  }))

const sameSet = (first: string[], second: string[]) =>
  first.length === second.length && first.every((value) => second.includes(value))

export const AdminUserScopesDialog = ({ user, onClose, onChanged }: Props) => {
  // Keep rendering the last user's content while the sheet animates out.
  const lastUserRef = useRef<AdminUser | null>(user)
  if (user) lastUserRef.current = user
  const displayUser = user ?? lastUserRef.current
  const userId = displayUser?.id ?? null
  const {
    scopes,
    error: scopesError,
    loading: scopesLoading,
    isValidating: scopesValidating,
    mutate: mutateScopes,
  } = useAdminUserScopes(userId)

  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null)
  const [draftCourses, setDraftCourses] = useState<DraftCourse[] | null>(null)
  const [draftOccurrences, setDraftOccurrences] = useState<DraftOccurrence[] | null>(null)
  // Snapshot the drafts were initialized from. Pending changes and mutations are
  // computed against this baseline, not the live SWR data, so a background
  // refresh never turns another superuser's change into local edits.
  const [baselineCourses, setBaselineCourses] = useState<DraftCourse[] | null>(null)
  const [baselineOccurrences, setBaselineOccurrences] = useState<DraftOccurrence[] | null>(null)
  const [saving, setSaving] = useState(false)
  // Seed the drafts only after a fresh response for this user, never from an
  // older cached snapshot that another superuser may have already changed.
  const [freshScopesLoaded, setFreshScopesLoaded] = useState(false)
  // After a partial save failure, block edits/saves until the server state has
  // been reloaded and the drafts have been reconciled against it.
  const [recoveryFailed, setRecoveryFailed] = useState(false)

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    setFreshScopesLoaded(false)
    mutateScopes()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setFreshScopesLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [userId, mutateScopes])

  useEffect(() => {
    if (!scopes || scopesError || scopesValidating || !freshScopesLoaded) return

    const nextCourses = toDraftCourses(scopes)
    const nextOccurrences = toDraftOccurrences(scopes)

    if (
      draftCourses === null ||
      draftOccurrences === null ||
      baselineCourses === null ||
      baselineOccurrences === null
    ) {
      setDraftCourses(nextCourses)
      setDraftOccurrences(nextOccurrences)
      setBaselineCourses(nextCourses)
      setBaselineOccurrences(nextOccurrences)
      return
    }

    // While the drafts are untouched, keep them in sync with fresh data so what
    // is shown always matches the baseline it will be compared against.
    const untouched =
      sameSet(
        draftCourses.map((course) => String(course.id)),
        baselineCourses.map((course) => String(course.id)),
      ) &&
      sameSet(
        draftOccurrences.map((occurrence) => occurrenceKey(occurrence)),
        baselineOccurrences.map((occurrence) => occurrenceKey(occurrence)),
      )
    if (!untouched) return

    const nextMatchesBaseline =
      sameSet(
        nextCourses.map((course) => String(course.id)),
        baselineCourses.map((course) => String(course.id)),
      ) &&
      sameSet(
        nextOccurrences.map((occurrence) => occurrenceKey(occurrence)),
        baselineOccurrences.map((occurrence) => occurrenceKey(occurrence)),
      )
    if (nextMatchesBaseline) return

    setDraftCourses(nextCourses)
    setDraftOccurrences(nextOccurrences)
    setBaselineCourses(nextCourses)
    setBaselineOccurrences(nextOccurrences)
  }, [
    scopes,
    scopesError,
    scopesValidating,
    freshScopesLoaded,
    draftCourses,
    draftOccurrences,
    baselineCourses,
    baselineOccurrences,
  ])

  const {
    data: catalogCourses,
    error: catalogError,
    mutate: retryCatalog,
  } = useSWR(userId ? ['v1/courses', 'all'] : null, catalogService.listAllCourses, { shouldRetryOnError: false })

  const {
    data: courseOccurrences,
    error: courseOccurrencesError,
    mutate: retryCourseOccurrences,
  } = useSWR(
    userId && selectedCourseId !== null ? ['v1/courses', selectedCourseId, 'occurrences', 'all'] : null,
    () => adminService.listCourseOccurrences(selectedCourseId as number),
    { shouldRetryOnError: false },
  )

  const courses = catalogCourses ?? []
  const selectedCourse = courses.find((course) => course.id === selectedCourseId) ?? null
  const scopedCourseIds = useMemo(() => new Set((draftCourses ?? []).map((course) => course.id)), [draftCourses])
  const scopedOccurrenceKeys = useMemo(
    () => new Set((draftOccurrences ?? []).map((occurrence) => occurrenceKey(occurrence))),
    [draftOccurrences],
  )

  const isUserRole = displayUser?.role === 'USER'
  const coursesLoading = Boolean(userId) && !catalogCourses && !catalogError
  const occurrencesLoading = selectedCourseId !== null && !courseOccurrences && !courseOccurrencesError
  const draftsReady =
    draftCourses !== null && draftOccurrences !== null && baselineCourses !== null && baselineOccurrences !== null

  const draftCourseIds = new Set((draftCourses ?? []).map((course) => course.id))
  const draftOccurrenceKeys = new Set((draftOccurrences ?? []).map((occurrence) => occurrenceKey(occurrence)))
  const baselineCourseIds = new Set((baselineCourses ?? []).map((course) => course.id))
  const baselineOccurrenceKeys = new Set((baselineOccurrences ?? []).map((occurrence) => occurrenceKey(occurrence)))
  const hasDraftScopes = (draftCourses?.length ?? 0) + (draftOccurrences?.length ?? 0) > 0

  const pendingCount =
    [...baselineCourseIds].filter((id) => !draftCourseIds.has(id)).length +
    [...draftCourseIds].filter((id) => !baselineCourseIds.has(id)).length +
    [...baselineOccurrenceKeys].filter((key) => !draftOccurrenceKeys.has(key)).length +
    [...draftOccurrenceKeys].filter((key) => !baselineOccurrenceKeys.has(key)).length

  const handleClose = () => {
    if (saving) return
    onClose()
  }

  const handleAddCourse = (course: DraftCourse) => {
    setDraftCourses((current) =>
      current && !current.some((item) => item.id === course.id) ? [...current, course] : current,
    )
  }

  const handleRemoveCourse = (courseId: number) => {
    setDraftCourses((current) => current?.filter((course) => course.id !== courseId) ?? current)
  }

  const handleAddOccurrence = (occurrence: CatalogCourseOccurrence) => {
    setDraftOccurrences((current) =>
      current && !current.some((item) => occurrenceKey(item) === occurrenceKey(occurrence))
        ? [
            ...current,
            {
              id: occurrence.id,
              year: occurrence.year,
              semester: occurrence.semester,
              acronym: occurrence.acronym,
              name: occurrence.name,
            },
          ]
        : current,
    )
  }

  const handleRemoveOccurrence = (key: string) => {
    setDraftOccurrences((current) => current?.filter((occurrence) => occurrenceKey(occurrence) !== key) ?? current)
  }

  const handleClearScopes = () => {
    if (saving) return
    setDraftCourses([])
    setDraftOccurrences([])
    setSelectedCourseId(null)
  }

  const reconcileAfterFailure = async (): Promise<boolean> => {
    if (!userId || !draftCourses || !draftOccurrences || !baselineCourses || !baselineOccurrences) {
      setRecoveryFailed(true)
      return false
    }

    try {
      // Fetch directly so a failed reload rejects instead of resolving cached
      // data like SWR's bound mutate would.
      const freshScopes = await adminService.getUserScopes(userId)
      await mutateScopes(freshScopes, { revalidate: false })

      const freshCourses = toDraftCourses(freshScopes)
      const freshOccurrences = toDraftOccurrences(freshScopes)
      const addedCourses = draftCourses.filter((course) => !baselineCourseIds.has(course.id))
      const removedCourseIds = new Set(
        baselineCourses.filter((course) => !draftCourseIds.has(course.id)).map((course) => course.id),
      )
      const addedOccurrences = draftOccurrences.filter(
        (occurrence) => !baselineOccurrenceKeys.has(occurrenceKey(occurrence)),
      )
      const removedOccurrenceKeys = new Set(
        baselineOccurrences
          .filter((occurrence) => !draftOccurrenceKeys.has(occurrenceKey(occurrence)))
          .map((occurrence) => occurrenceKey(occurrence)),
      )

      // Rebase the edits that have not been confirmed yet onto the refreshed
      // server state so unsent changes are not silently dropped.
      const nextCourses = [
        ...freshCourses.filter((course) => !removedCourseIds.has(course.id)),
        ...addedCourses.filter((course) => !freshCourses.some((fresh) => fresh.id === course.id)),
      ]
      const nextOccurrences = [
        ...freshOccurrences.filter((occurrence) => !removedOccurrenceKeys.has(occurrenceKey(occurrence))),
        ...addedOccurrences.filter(
          (occurrence) => !freshOccurrences.some((fresh) => occurrenceKey(fresh) === occurrenceKey(occurrence)),
        ),
      ]

      setBaselineCourses(freshCourses)
      setBaselineOccurrences(freshOccurrences)
      setDraftCourses(nextCourses)
      setDraftOccurrences(nextOccurrences)
      setRecoveryFailed(false)
      return true
    } catch {
      setRecoveryFailed(true)
      return false
    }
  }

  const handleRetryRecovery = async () => {
    if (saving) return
    setSaving(true)
    try {
      await reconcileAfterFailure()
    } finally {
      setSaving(false)
    }
  }

  const handleSave = async () => {
    if (saving || recoveryFailed) return

    if (!userId || !draftCourses || !draftOccurrences || !baselineCourses || !baselineOccurrences) {
      onClose()
      return
    }

    const operations: Array<() => Promise<void>> = []

    for (const course of baselineCourses) {
      if (!draftCourseIds.has(course.id)) {
        operations.push(() => adminService.revokeCourseScope(userId, course.id))
      }
    }
    for (const occurrence of baselineOccurrences) {
      if (!draftOccurrenceKeys.has(occurrenceKey(occurrence))) {
        operations.push(() => adminService.revokeOccurrenceScope(userId, occurrence.id, occurrence.year))
      }
    }
    for (const course of draftCourses) {
      if (!baselineCourseIds.has(course.id)) {
        operations.push(() => adminService.grantCourseScope(userId, course.id))
      }
    }
    for (const occurrence of draftOccurrences) {
      if (!baselineOccurrenceKeys.has(occurrenceKey(occurrence))) {
        operations.push(() => adminService.grantOccurrenceScope(userId, occurrence.id, occurrence.year))
      }
    }

    if (operations.length === 0) {
      onClose()
      return
    }

    setSaving(true)

    let mutated = false
    try {
      for (const operation of operations) {
        await operation()
        mutated = true
      }
      await invalidateAdminActivity()
      toast({ title: 'Alterações guardadas.', variant: 'positive' })
      // Close before the follow-up refresh so a failed refresh can never turn a
      // successful save into a visible or remembered scopes error.
      onClose()
      const [freshScopes] = await Promise.all([
        adminService.getUserScopes(userId).catch(() => null),
        Promise.resolve(onChanged?.()).catch(() => undefined),
      ])
      if (freshScopes) {
        await mutateScopes(freshScopes, { revalidate: false }).catch(() => undefined)
      }
    } catch (caughtError) {
      // Earlier operations may have been committed, and their audit rows are
      // already written, so the global activity cache must still be cleared.
      if (mutated) await invalidateAdminActivity()
      // Earlier operations may already be committed, so reload the stored
      // scopes and refresh the list before letting the admin carry on.
      const reloaded = await reconcileAfterFailure()
      await Promise.resolve(onChanged?.()).catch(() => undefined)

      const message =
        caughtError instanceof Error && caughtError.message ? caughtError.message : 'Erro de rede. Tente novamente.'
      toast({
        title: message,
        description: reloaded
          ? undefined
          : 'Não foi possível recarregar os escopos. Use "Tentar novamente" para continuar.',
        variant: 'negative',
      })
    } finally {
      setSaving(false)
    }
  }

  const statusLabel =
    pendingCount === 0
      ? 'Sem alterações por guardar.'
      : pendingCount === 1
        ? '1 alteração por guardar.'
        : `${pendingCount} alterações por guardar.`

  return (
    <Dialog
      open={Boolean(user)}
      onOpenChange={(open) => {
        if (!open) handleClose()
      }}
    >
      <Dialog.Content className="flex h-[min(85dvh,30rem)] flex-col overflow-hidden md:h-[30rem] md:max-w-lg">
        <div className="flex shrink-0 flex-col gap-1">
          <div className="flex items-start justify-between gap-3">
            <Dialog.Title className="pb-0 text-base font-semibold">Gerir escopos</Dialog.Title>
            <Button
              variant="ghost"
              size="sm"
              square
              onClick={handleClose}
              disabled={saving}
              aria-label="Fechar"
              title="Fechar"
              className="-mt-1 -mr-1"
            >
              <X size={18} />
            </Button>
          </div>
          <div className="flex items-center justify-between gap-2">
            {displayUser ? (
              <Dialog.Description className="flex min-w-0 flex-wrap items-center gap-1.5 pb-0 text-xs text-muted-foreground">
                <span className="truncate">
                  {displayUser.name} ({displayUser.id})
                </span>
                <Badge
                  size="xs"
                  variant={ROLE_BADGE_VARIANTS[displayUser.role]}
                  className={ROLE_BADGE_TEXT_CLASSES[displayUser.role]}
                >
                  {ROLE_LABELS[displayUser.role]}
                </Badge>
              </Dialog.Description>
            ) : (
              <span />
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={handleClearScopes}
              disabled={saving || recoveryFailed || !draftsReady || !hasDraftScopes}
              title="Limpar todos os escopos"
              className="shrink-0 px-1.5 text-error hover:bg-error/10"
            >
              <Eraser size={14} />
              Limpar escopos
            </Button>
          </div>
        </div>

        {isUserRole && (
          <p className="mt-2 shrink-0 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
            Para conceder escopos, altere primeiro a função para Admin ou Superuser. Pode remover os escopos existentes.
          </p>
        )}

        {(scopesLoading || (scopes && !draftsReady && !scopesError)) && (
          <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner size="sm" /> A carregar escopos…
          </div>
        )}

        {scopesError && (
          <div
            role="alert"
            className="m-auto flex max-w-sm flex-col items-center gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-center text-sm text-error"
          >
            <span>{scopesError instanceof Error ? scopesError.message : 'Erro ao carregar escopos.'}</span>
            <Button variant="outline" size="sm" onClick={() => mutateScopes()}>
              Tentar novamente
            </Button>
          </div>
        )}

        {recoveryFailed && !scopesError && (
          <div
            role="alert"
            className="m-auto flex max-w-sm flex-col items-center gap-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-center text-sm text-error"
          >
            <span>Algumas alterações podem ter sido guardadas, mas não foi possível recarregar os escopos.</span>
            <Button variant="outline" size="sm" onClick={handleRetryRecovery} disabled={saving}>
              Tentar novamente
            </Button>
          </div>
        )}

        {!scopesLoading &&
          !scopesError &&
          !recoveryFailed &&
          scopes &&
          draftsReady &&
          draftCourses &&
          draftOccurrences && (
            <>
              <Tabs variant="underline" className="mt-2 flex min-h-0 flex-1 flex-col">
                <Tabs.Items className="mb-3 w-full shrink-0">
                  <Tabs.Item className="flex-1 px-2 text-sm whitespace-nowrap">
                    <span className="inline-flex items-baseline gap-1">
                      Cursos
                      <span className="text-xs font-normal tabular-nums text-muted-foreground">
                        {draftCourses.length}
                      </span>
                    </span>
                  </Tabs.Item>
                  <Tabs.Item className="flex-1 px-2 text-sm whitespace-nowrap">
                    <span className="inline-flex items-baseline gap-1">
                      Unidades curriculares
                      <span className="text-xs font-normal tabular-nums text-muted-foreground">
                        {draftOccurrences.length}
                      </span>
                    </span>
                  </Tabs.Item>
                </Tabs.Items>

                <Tabs.Panels className="flex min-h-0 flex-1 flex-col">
                  <Tabs.Panel className="flex min-h-0 flex-1 flex-col gap-2.5">
                    {!isUserRole && (
                      <CourseMenu
                        courses={courses}
                        scopedCourseIds={scopedCourseIds}
                        loading={coursesLoading}
                        error={catalogError}
                        onRetry={() => retryCatalog()}
                        onSelect={handleAddCourse}
                        placeholder="Adicionar curso…"
                        disabled={saving}
                      />
                    )}

                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-border">
                      {draftCourses.length === 0 ? (
                        <p className="flex h-full items-center justify-center p-4 text-center text-sm text-muted-foreground">
                          Sem cursos atribuídos.
                        </p>
                      ) : (
                        <ul className="divide-y divide-border">
                          {draftCourses.map((course) => (
                            <li
                              key={course.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                              title={`${course.acronym} — ${course.name}`}
                            >
                              <span className="min-w-0 truncate">
                                <span className="font-medium">{course.acronym}</span>
                                <span className="text-muted-foreground"> — {course.name}</span>
                                {course.year !== undefined && (
                                  <span className="ml-1.5 text-xs text-muted-foreground">{course.year}</span>
                                )}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                square
                                disabled={saving}
                                onClick={() => handleRemoveCourse(course.id)}
                                aria-label={`Remover curso ${course.acronym}`}
                                title="Remover"
                                className="size-9 shrink-0 text-muted-foreground hover:bg-error/10 hover:text-error"
                              >
                                <Trash2 size={15} />
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </Tabs.Panel>

                  <Tabs.Panel className="flex min-h-0 flex-1 flex-col gap-2.5">
                    {!isUserRole && (
                      <div className="grid shrink-0 grid-cols-1 gap-2 sm:grid-cols-2">
                        <CourseMenu
                          courses={courses}
                          selectedCourseId={selectedCourseId}
                          loading={coursesLoading}
                          error={catalogError}
                          onRetry={() => retryCatalog()}
                          onSelect={(course) => setSelectedCourseId(course.id)}
                          placeholder={selectedCourse ? `${selectedCourse.acronym} — ${selectedCourse.name}` : 'Curso…'}
                          disabled={saving}
                        />
                        <OccurrenceMenu
                          occurrences={courseOccurrences ?? []}
                          scopedKeys={scopedOccurrenceKeys}
                          loading={occurrencesLoading}
                          error={courseOccurrencesError ?? null}
                          onRetry={() => retryCourseOccurrences()}
                          onSelect={handleAddOccurrence}
                          placeholder={selectedCourseId === null ? 'Primeiro o curso…' : 'Unidade curricular…'}
                          disabled={selectedCourseId === null || saving}
                        />
                      </div>
                    )}

                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-border">
                      {draftOccurrences.length === 0 ? (
                        <p className="flex h-full items-center justify-center p-4 text-center text-sm text-muted-foreground">
                          Sem unidades curriculares atribuídas.
                        </p>
                      ) : (
                        <ul className="divide-y divide-border">
                          {draftOccurrences.map((occurrence) => {
                            const key = occurrenceKey(occurrence)
                            return (
                              <li
                                key={key}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                                title={`${occurrence.acronym} — ${occurrence.name}`}
                              >
                                <span className="min-w-0">
                                  <span className="block truncate">
                                    <span className="font-medium">{occurrence.acronym}</span>
                                    <span className="text-muted-foreground"> — {occurrence.name}</span>
                                  </span>
                                  <span className="block text-xs text-muted-foreground">
                                    {occurrence.year} · {occurrence.semester}º semestre
                                  </span>
                                </span>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  square
                                  disabled={saving}
                                  onClick={() => handleRemoveOccurrence(key)}
                                  aria-label={`Remover unidade curricular ${occurrence.acronym}`}
                                  title="Remover"
                                  className="size-9 shrink-0 text-muted-foreground hover:bg-error/10 hover:text-error"
                                >
                                  <Trash2 size={15} />
                                </Button>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>
                  </Tabs.Panel>
                </Tabs.Panels>
              </Tabs>

              <div className="mt-3 flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">{statusLabel}</p>
                <div className="flex shrink-0 items-center justify-end gap-2">
                  <Button variant="destructive-outline" onClick={handleClose} disabled={saving}>
                    Cancelar
                  </Button>
                  <Button onClick={handleSave} isLoading={saving} disabled={saving || pendingCount === 0}>
                    Guardar
                  </Button>
                </div>
              </div>
            </>
          )}
      </Dialog.Content>
    </Dialog>
  )
}
