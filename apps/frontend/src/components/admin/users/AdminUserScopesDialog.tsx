import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import { Trash2, X } from 'lucide-react'
import adminService, { type AdminUser, type CatalogCourseOccurrence } from '../../../api/services/adminService'
import catalogService from '../../../api/services/catalogService'
import useAdminUserScopes from '../../../hooks/admin/useAdminUserScopes'
import { Dialog } from '../../ui/new/dialog'
import { Button } from '../../ui/new/button'
import { Badge } from '../../ui/new/badge'
import { Spinner } from '../../ui/new/spinner'
import { Tabs } from '../../ui/new/tabs'
import { toast } from '../../ui/new/toaster'
import { ROLE_BADGE_VARIANTS, ROLE_LABELS } from './userRoles'
import { CourseMenu, OccurrenceMenu } from './ScopePickers'

type Props = {
  user: AdminUser | null
  onClose: () => void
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

export const AdminUserScopesDialog = ({ user, onClose }: Props) => {
  const userId = user?.id ?? null
  const { scopes, error: scopesError, loading: scopesLoading, mutate: mutateScopes } = useAdminUserScopes(userId)

  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null)
  const [draftCourses, setDraftCourses] = useState<DraftCourse[] | null>(null)
  const [draftOccurrences, setDraftOccurrences] = useState<DraftOccurrence[] | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!scopes || draftCourses !== null || draftOccurrences !== null) return

    setDraftCourses(
      scopes.courses.map((course) => ({
        id: course.id,
        acronym: course.acronym,
        name: course.name,
        year: course.year,
      })),
    )
    setDraftOccurrences(
      scopes.occurrences.map((occurrence) => ({
        id: occurrence.id,
        year: occurrence.year,
        semester: occurrence.semester,
        acronym: occurrence.acronym,
        name: occurrence.name,
      })),
    )
  }, [scopes, draftCourses, draftOccurrences])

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

  const isUserRole = user?.role === 'USER'
  const coursesLoading = Boolean(userId) && !catalogCourses && !catalogError
  const occurrencesLoading = selectedCourseId !== null && !courseOccurrences && !courseOccurrencesError
  const draftsReady = draftCourses !== null && draftOccurrences !== null

  const draftCourseIds = new Set((draftCourses ?? []).map((course) => course.id))
  const draftOccurrenceKeys = new Set((draftOccurrences ?? []).map((occurrence) => occurrenceKey(occurrence)))
  const initialCourseIds = new Set((scopes?.courses ?? []).map((course) => course.id))
  const initialOccurrenceKeys = new Set((scopes?.occurrences ?? []).map((occurrence) => occurrenceKey(occurrence)))

  const pendingCount =
    [...initialCourseIds].filter((id) => !draftCourseIds.has(id)).length +
    [...draftCourseIds].filter((id) => !initialCourseIds.has(id)).length +
    [...initialOccurrenceKeys].filter((key) => !draftOccurrenceKeys.has(key)).length +
    [...draftOccurrenceKeys].filter((key) => !initialOccurrenceKeys.has(key)).length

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

  const handleSave = async () => {
    if (saving) return

    if (!userId || !scopes || !draftCourses || !draftOccurrences) {
      onClose()
      return
    }

    const operations: Array<() => Promise<void>> = []

    for (const course of scopes.courses) {
      if (!draftCourseIds.has(course.id)) {
        operations.push(() => adminService.revokeCourseScope(userId, course.id))
      }
    }
    for (const occurrence of scopes.occurrences) {
      if (!draftOccurrenceKeys.has(occurrenceKey(occurrence))) {
        operations.push(() => adminService.revokeOccurrenceScope(userId, occurrence.id, occurrence.year))
      }
    }
    for (const course of draftCourses) {
      if (!initialCourseIds.has(course.id)) {
        operations.push(() => adminService.grantCourseScope(userId, course.id))
      }
    }
    for (const occurrence of draftOccurrences) {
      if (!initialOccurrenceKeys.has(occurrenceKey(occurrence))) {
        operations.push(() => adminService.grantOccurrenceScope(userId, occurrence.id, occurrence.year))
      }
    }

    if (operations.length === 0) {
      onClose()
      return
    }

    setSaving(true)

    try {
      for (const operation of operations) {
        await operation()
      }
      await mutateScopes().catch(() => undefined)
      toast({ title: 'Alterações guardadas.', variant: 'positive' })
      onClose()
    } catch (caughtError) {
      toast({
        title:
          caughtError instanceof Error && caughtError.message ? caughtError.message : 'Erro de rede. Tente novamente.',
        variant: 'negative',
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={Boolean(user)}
      onOpenChange={(open) => {
        if (!open) handleClose()
      }}
    >
      <Dialog.Content className="w-full max-w-xl p-5 md:max-w-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Dialog.Title className="pb-1">Gerir escopos</Dialog.Title>
            {user && (
              <Dialog.Description className="flex flex-wrap items-center gap-2 pb-0">
                <span>
                  {user.name} ({user.id})
                </span>
                <Badge size="sm" variant={ROLE_BADGE_VARIANTS[user.role]}>
                  {ROLE_LABELS[user.role]}
                </Badge>
              </Dialog.Description>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            square
            onClick={handleClose}
            disabled={saving}
            aria-label="Fechar"
            title="Fechar"
          >
            <X size={18} />
          </Button>
        </div>

        {isUserRole && (
          <p className="mt-2 mb-3 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
            Para conceder escopos, altere primeiro a função para Admin ou Superuser. Pode remover os escopos existentes.
          </p>
        )}

        {(scopesLoading || (scopes && !draftsReady)) && (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Spinner size="sm" /> A carregar escopos…
          </p>
        )}

        {scopesError && (
          <div
            role="alert"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-sm text-error"
          >
            <span>{scopesError instanceof Error ? scopesError.message : 'Erro ao carregar escopos.'}</span>
            <Button variant="outline" size="sm" onClick={() => mutateScopes()}>
              Tentar novamente
            </Button>
          </div>
        )}

        {!scopesLoading && !scopesError && scopes && draftsReady && draftCourses && draftOccurrences && (
          <>
            <Tabs>
              <Tabs.Items className="mt-3 w-full">
                <Tabs.Item className="flex-1">Cursos ({draftCourses.length})</Tabs.Item>
                <Tabs.Item className="flex-1">Unidades curriculares ({draftOccurrences.length})</Tabs.Item>
              </Tabs.Items>

              <Tabs.Panels>
                <Tabs.Panel className="flex flex-col gap-3">
                  {!isUserRole && (
                    <div className="flex flex-col gap-1.5">
                      <p className="text-sm font-medium">Adicionar curso</p>
                      <CourseMenu
                        courses={courses}
                        scopedCourseIds={scopedCourseIds}
                        loading={coursesLoading}
                        error={catalogError}
                        onRetry={() => retryCatalog()}
                        onSelect={handleAddCourse}
                        placeholder="Selecionar curso"
                        disabled={saving}
                      />
                    </div>
                  )}

                  {draftCourses.length === 0 ? (
                    <p className="py-4 text-center text-sm text-muted-foreground">Sem cursos atribuídos.</p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {draftCourses.map((course) => (
                        <li
                          key={course.id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm"
                        >
                          <span className="min-w-0 truncate">
                            <span className="font-medium">{course.acronym}</span> — {course.name}
                            {course.year !== undefined && (
                              <span className="ml-2 text-muted-foreground">{course.year}</span>
                            )}
                          </span>
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={saving}
                            onClick={() => handleRemoveCourse(course.id)}
                            aria-label={`Remover curso ${course.acronym}`}
                          >
                            <Trash2 size={14} />
                            Remover
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Tabs.Panel>

                <Tabs.Panel className="flex flex-col gap-3">
                  {!isUserRole && (
                    <div className="flex flex-col gap-1.5">
                      <p className="text-sm font-medium">Adicionar unidade curricular</p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="flex flex-col gap-1">
                          <label className="text-xs text-muted-foreground">Curso</label>
                          <CourseMenu
                            courses={courses}
                            selectedCourseId={selectedCourseId}
                            loading={coursesLoading}
                            error={catalogError}
                            onRetry={() => retryCatalog()}
                            onSelect={(course) => setSelectedCourseId(course.id)}
                            placeholder={
                              selectedCourse ? `${selectedCourse.acronym} — ${selectedCourse.name}` : 'Selecionar curso'
                            }
                            disabled={saving}
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="text-xs text-muted-foreground">Unidade curricular</label>
                          <OccurrenceMenu
                            occurrences={courseOccurrences ?? []}
                            scopedKeys={scopedOccurrenceKeys}
                            loading={occurrencesLoading}
                            error={courseOccurrencesError ?? null}
                            onRetry={() => retryCourseOccurrences()}
                            onSelect={handleAddOccurrence}
                            placeholder={
                              selectedCourseId === null ? 'Escolha primeiro o curso' : 'Selecionar unidade curricular'
                            }
                            disabled={selectedCourseId === null || saving}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {draftOccurrences.length === 0 ? (
                    <p className="py-4 text-center text-sm text-muted-foreground">
                      Sem unidades curriculares atribuídas.
                    </p>
                  ) : (
                    <ul className="max-h-64 flex flex-col gap-1 overflow-y-auto">
                      {draftOccurrences.map((occurrence) => {
                        const key = occurrenceKey(occurrence)
                        return (
                          <li
                            key={key}
                            className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm"
                          >
                            <span className="min-w-0 truncate">
                              <span className="font-medium">{occurrence.acronym}</span> — {occurrence.name}
                              <span className="ml-2 text-muted-foreground">
                                {occurrence.year} · {occurrence.semester}º semestre
                              </span>
                            </span>
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={saving}
                              onClick={() => handleRemoveOccurrence(key)}
                              aria-label={`Remover unidade curricular ${occurrence.acronym}`}
                            >
                              <Trash2 size={14} />
                              Remover
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </Tabs.Panel>
              </Tabs.Panels>
            </Tabs>

            <Dialog.Actions className="mt-4 flex-row flex-wrap items-center justify-between gap-3 sm:justify-between">
              <p className="text-xs text-muted-foreground">
                {pendingCount === 0
                  ? 'Sem alterações por guardar.'
                  : pendingCount === 1
                    ? '1 alteração por guardar.'
                    : `${pendingCount} alterações por guardar.`}
              </p>
              <Button onClick={handleSave} isLoading={saving} disabled={saving}>
                Guardar
              </Button>
            </Dialog.Actions>
          </>
        )}
      </Dialog.Content>
    </Dialog>
  )
}
