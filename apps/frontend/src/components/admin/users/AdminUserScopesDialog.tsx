import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import { Trash2 } from 'lucide-react'
import adminService, {
  type AdminCourse,
  type AdminOccurrence,
  type AdminUser,
  type CatalogCourseOccurrence,
} from '../../../api/services/adminService'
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

const occurrenceKey = (occurrence: { id: number; year: number }) => `${occurrence.id}:${occurrence.year}`

export const AdminUserScopesDialog = ({ user, onClose }: Props) => {
  const userId = user?.id ?? null
  const { scopes, error: scopesError, loading: scopesLoading, mutate: mutateScopes } = useAdminUserScopes(userId)

  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null)
  const [pendingAction, setPendingAction] = useState<string | null>(null)

  useEffect(() => {
    setSelectedCourseId(null)
    setPendingAction(null)
  }, [userId])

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
  const scopedCourseIds = useMemo(() => new Set((scopes?.courses ?? []).map((course) => course.id)), [scopes])
  const scopedOccurrenceKeys = useMemo(
    () => new Set((scopes?.occurrences ?? []).map((occurrence) => occurrenceKey(occurrence))),
    [scopes],
  )

  const isUserRole = user?.role === 'USER'
  const coursesLoading = Boolean(userId) && !catalogCourses && !catalogError
  const occurrencesLoading = selectedCourseId !== null && !courseOccurrences && !courseOccurrencesError

  const handleClose = () => {
    if (pendingAction) return
    onClose()
  }

  const runScopeMutation = async (key: string, action: () => Promise<void>, successMessage: string) => {
    setPendingAction(key)

    try {
      await action()
      await mutateScopes()
      toast({ title: successMessage, variant: 'positive' })
    } catch (caughtError) {
      toast({
        title:
          caughtError instanceof Error && caughtError.message ? caughtError.message : 'Erro de rede. Tente novamente.',
        variant: 'negative',
      })
    } finally {
      setPendingAction(null)
    }
  }

  const handleGrantCourse = async (course: { id: number; acronym: string }) => {
    if (!userId) return
    await runScopeMutation(
      `grant-course:${course.id}`,
      () => adminService.grantCourseScope(userId, course.id),
      `Escopo do curso ${course.acronym} concedido.`,
    )
  }

  const handleRevokeCourse = async (course: AdminCourse) => {
    if (!userId) return
    await runScopeMutation(
      `revoke-course:${course.id}`,
      () => adminService.revokeCourseScope(userId, course.id),
      `Escopo do curso ${course.acronym} revogado.`,
    )
  }

  const handleGrantOccurrence = async (occurrence: CatalogCourseOccurrence) => {
    if (!userId) return
    await runScopeMutation(
      `grant-occurrence:${occurrenceKey(occurrence)}`,
      () => adminService.grantOccurrenceScope(userId, occurrence.id, occurrence.year),
      `Escopo de ${occurrence.acronym} (${occurrence.year}) concedido.`,
    )
  }

  const handleRevokeOccurrence = async (occurrence: AdminOccurrence) => {
    if (!userId) return
    await runScopeMutation(
      `revoke-occurrence:${occurrenceKey(occurrence)}`,
      () => adminService.revokeOccurrenceScope(userId, occurrence.id, occurrence.year),
      `Escopo de ${occurrence.acronym} (${occurrence.year}) revogado.`,
    )
  }

  return (
    <Dialog
      open={Boolean(user)}
      onOpenChange={(open) => {
        if (!open) handleClose()
      }}
    >
      <Dialog.Content className="w-full max-w-xl p-5 md:max-w-xl">
        <Dialog.Title>Gerir escopos</Dialog.Title>
        {user && (
          <Dialog.Description className="flex flex-wrap items-center gap-2">
            <span>
              {user.name} ({user.id})
            </span>
            <Badge size="sm" variant={ROLE_BADGE_VARIANTS[user.role]}>
              {ROLE_LABELS[user.role]}
            </Badge>
          </Dialog.Description>
        )}

        {isUserRole && (
          <p className="mb-3 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
            Para conceder escopos, altere primeiro a função para Admin ou Superuser. Pode remover os escopos existentes.
          </p>
        )}

        {scopesLoading && (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Spinner size="sm" /> A carregar escopos…
          </p>
        )}

        {scopesError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-sm text-error"
          >
            <span>{scopesError instanceof Error ? scopesError.message : 'Erro ao carregar escopos.'}</span>
            <Button variant="outline" size="sm" onClick={() => mutateScopes()}>
              Tentar novamente
            </Button>
          </div>
        )}

        {!scopesLoading && !scopesError && scopes && (
          <Tabs>
            <Tabs.Items className="w-full">
              <Tabs.Item className="flex-1">Cursos ({scopes.courses.length})</Tabs.Item>
              <Tabs.Item className="flex-1">Unidades curriculares ({scopes.occurrences.length})</Tabs.Item>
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
                      onSelect={handleGrantCourse}
                      placeholder="Selecionar curso"
                      disabled={pendingAction !== null}
                    />
                  </div>
                )}

                {scopes.courses.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">Sem cursos atribuídos.</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {scopes.courses.map((course) => (
                      <li
                        key={course.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm"
                      >
                        <span className="min-w-0 truncate">
                          <span className="font-medium">{course.acronym}</span> — {course.name}
                          <span className="ml-2 text-muted-foreground">{course.year}</span>
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={pendingAction !== null}
                          isLoading={pendingAction === `revoke-course:${course.id}`}
                          onClick={() => handleRevokeCourse(course)}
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
                          disabled={pendingAction !== null}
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
                          onSelect={handleGrantOccurrence}
                          placeholder={
                            selectedCourseId === null ? 'Escolha primeiro o curso' : 'Selecionar unidade curricular'
                          }
                          disabled={selectedCourseId === null || pendingAction !== null}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {scopes.occurrences.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">
                    Sem unidades curriculares atribuídas.
                  </p>
                ) : (
                  <ul className="max-h-64 flex flex-col gap-1 overflow-y-auto">
                    {scopes.occurrences.map((occurrence) => {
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
                            disabled={pendingAction !== null}
                            isLoading={pendingAction === `revoke-occurrence:${key}`}
                            onClick={() => handleRevokeOccurrence(occurrence)}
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
        )}

        <Dialog.Actions className="mt-4 justify-end">
          <Button variant="outline" onClick={handleClose} disabled={pendingAction !== null}>
            Fechar
          </Button>
        </Dialog.Actions>
      </Dialog.Content>
    </Dialog>
  )
}
