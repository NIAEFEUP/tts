import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import adminService, {
  type AdminCourse,
  type AdminOccurrence,
  type AdminUser,
  type CatalogCourseOccurrence,
} from '../../../api/services/adminService'
import catalogService from '../../../api/services/catalogService'
import useAdminUserScopes from '../../../hooks/admin/useAdminUserScopes'
import { cn } from '../../../lib/utils'
import { Dialog } from '../../ui/new/dialog'
import { Button } from '../../ui/new/button'
import { Input } from '../../ui/new/input'
import { Badge } from '../../ui/new/badge'
import { Spinner } from '../../ui/new/spinner'
import { ROLE_BADGE_VARIANTS, ROLE_LABELS } from './userRoles'

type Feedback = {
  type: 'success' | 'error'
  message: string
}

type Props = {
  user: AdminUser | null
  onClose: () => void
}

const occurrenceKey = (occurrence: { id: number; year: number }) => `${occurrence.id}:${occurrence.year}`

export const AdminUserScopesDialog = ({ user, onClose }: Props) => {
  const userId = user?.id ?? null
  const { scopes, error: scopesError, loading: scopesLoading, mutate: mutateScopes } = useAdminUserScopes(userId)

  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null)
  const [courseSearch, setCourseSearch] = useState('')
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [pendingAction, setPendingAction] = useState<string | null>(null)

  useEffect(() => {
    setSelectedCourseId(null)
    setCourseSearch('')
    setFeedback(null)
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
  const filteredCourses = useMemo(() => {
    const term = courseSearch.trim().toLowerCase()
    if (!term) return courses
    return courses.filter(
      (course) => course.acronym.toLowerCase().includes(term) || course.name.toLowerCase().includes(term),
    )
  }, [courses, courseSearch])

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
    setFeedback(null)

    try {
      await action()
      await mutateScopes()
      setFeedback({ type: 'success', message: successMessage })
    } catch (caughtError) {
      setFeedback({
        type: 'error',
        message: caughtError instanceof Error ? caughtError.message : 'Erro de rede. Tente novamente.',
      })
    } finally {
      setPendingAction(null)
    }
  }

  const handleGrantCourse = async () => {
    if (!userId || selectedCourseId === null) return
    await runScopeMutation(
      'grant-course',
      () => adminService.grantCourseScope(userId, selectedCourseId),
      'Escopo de curso concedido.',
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
      <Dialog.Content className="w-full max-w-2xl p-5 md:max-w-2xl">
        <Dialog.Title>Gerir escopos</Dialog.Title>
        {user && (
          <Dialog.Description>
            Cursos e unidades curriculares que {user.name} ({user.id}) pode administrar.
          </Dialog.Description>
        )}

        {user && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background-secondary px-3 py-2 text-sm">
            <span className="font-semibold">{user.name}</span>
            <span>{user.id}</span>
            <Badge size="sm" variant={ROLE_BADGE_VARIANTS[user.role]}>
              {ROLE_LABELS[user.role]}
            </Badge>
          </div>
        )}

        {isUserRole && (
          <div className="mt-3 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
            Este utilizador tem a função Utilizador. Para conceder escopos, altere primeiro a função para Admin ou
            Superuser. Pode revogar escopos existentes.
          </div>
        )}

        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            className={cn(
              'mt-3 rounded-xl border px-3 py-2 text-sm',
              feedback.type === 'success'
                ? 'border-success/30 bg-success/10 text-success'
                : 'border-error/30 bg-error/10 text-error',
            )}
          >
            {feedback.message}
          </div>
        )}

        {scopesLoading && (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner size="sm" /> A carregar escopos…
          </p>
        )}

        {scopesError && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-sm text-error"
          >
            <span>{scopesError instanceof Error ? scopesError.message : 'Erro ao carregar escopos.'}</span>
            <Button variant="outline" size="sm" onClick={() => mutateScopes()}>
              Tentar novamente
            </Button>
          </div>
        )}

        {!scopesLoading && !scopesError && scopes && (
          <div className="mt-4 flex flex-col gap-5">
            <section className="flex flex-col gap-2">
              <h3 className="font-semibold">Cursos atribuídos</h3>
              {scopes.courses.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum curso atribuído.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {scopes.courses.map((course) => (
                    <li
                      key={course.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm"
                    >
                      <span className="min-w-0">
                        <span className="font-medium">{course.acronym}</span> — {course.name} ({course.year})
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pendingAction !== null}
                        isLoading={pendingAction === `revoke-course:${course.id}`}
                        onClick={() => handleRevokeCourse(course)}
                      >
                        Revogar
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="font-semibold">Unidades curriculares atribuídas</h3>
              {scopes.occurrences.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma unidade curricular atribuída.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {scopes.occurrences.map((occurrence) => {
                    const key = occurrenceKey(occurrence)
                    return (
                      <li
                        key={key}
                        className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm"
                      >
                        <span className="min-w-0">
                          <span className="font-medium">{occurrence.acronym}</span> — {occurrence.name}
                          <span className="ml-2 text-muted-foreground">
                            {occurrence.year} · {occurrence.semester}º semestre
                          </span>
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pendingAction !== null}
                          isLoading={pendingAction === `revoke-occurrence:${key}`}
                          onClick={() => handleRevokeOccurrence(occurrence)}
                        >
                          Revogar
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            {!isUserRole && (
              <section className="flex flex-col gap-3 rounded-xl border border-border p-3">
                <div>
                  <h3 className="font-semibold">Conceder escopo de curso</h3>
                  <p className="text-sm text-muted-foreground">
                    Pesquise e selecione um curso para conceder escopo de administração.
                  </p>
                </div>

                {catalogError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-error">
                    <span>Erro ao carregar os cursos.</span>
                    <Button variant="outline" size="sm" onClick={() => retryCatalog()}>
                      Tentar novamente
                    </Button>
                  </div>
                )}

                {coursesLoading && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Spinner size="sm" /> A carregar cursos…
                  </p>
                )}

                {!coursesLoading && !catalogError && (
                  <>
                    <Input
                      size="sm"
                      value={courseSearch}
                      onChange={(event) => setCourseSearch(event.target.value)}
                      placeholder="Pesquisar curso por sigla ou nome"
                      aria-label="Pesquisar curso"
                    />
                    <div className="max-h-40 overflow-y-auto rounded-lg border border-border">
                      {filteredCourses.length === 0 ? (
                        <p className="px-3 py-2 text-sm text-muted-foreground">Nenhum curso encontrado.</p>
                      ) : (
                        filteredCourses.map((course) => (
                          <button
                            key={course.id}
                            type="button"
                            onClick={() => setSelectedCourseId(course.id)}
                            className={cn(
                              'flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-foreground/5',
                              selectedCourseId === course.id && 'bg-foreground/10',
                            )}
                          >
                            <span className="font-medium">{course.acronym}</span>
                            <span className="truncate text-muted-foreground">{course.name}</span>
                          </button>
                        ))
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-54 text-sm text-muted-foreground">
                        {selectedCourse
                          ? `${selectedCourse.acronym} — ${selectedCourse.name}`
                          : 'Nenhum curso selecionado.'}
                      </span>
                      <Button
                        size="sm"
                        disabled={
                          selectedCourseId === null || scopedCourseIds.has(selectedCourseId) || pendingAction !== null
                        }
                        isLoading={pendingAction === 'grant-course'}
                        onClick={handleGrantCourse}
                      >
                        {selectedCourseId !== null && scopedCourseIds.has(selectedCourseId)
                          ? 'Curso já atribuído'
                          : 'Conceder curso'}
                      </Button>
                    </div>
                  </>
                )}
              </section>
            )}

            {!isUserRole && (
              <section className="flex flex-col gap-3 rounded-xl border border-border p-3">
                <div>
                  <h3 className="font-semibold">Conceder escopo de unidade curricular</h3>
                  <p className="text-sm text-muted-foreground">
                    Selecione um curso acima para ver as suas unidades curriculares e conceder escopo a uma ocorrência.
                  </p>
                </div>

                {selectedCourseId === null && (
                  <p className="text-sm text-muted-foreground">Selecione primeiro um curso.</p>
                )}

                {selectedCourseId !== null && courseOccurrencesError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-error">
                    <span>Erro ao carregar as unidades curriculares do curso.</span>
                    <Button variant="outline" size="sm" onClick={() => retryCourseOccurrences()}>
                      Tentar novamente
                    </Button>
                  </div>
                )}

                {selectedCourseId !== null && occurrencesLoading && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Spinner size="sm" /> A carregar unidades curriculares…
                  </p>
                )}

                {selectedCourseId !== null &&
                  !occurrencesLoading &&
                  !courseOccurrencesError &&
                  courseOccurrences?.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      Este curso não tem unidades curriculares disponíveis.
                    </p>
                  )}

                {selectedCourseId !== null &&
                  !occurrencesLoading &&
                  !courseOccurrencesError &&
                  (courseOccurrences?.length ?? 0) > 0 && (
                    <ul className="max-h-56 flex flex-col gap-1 overflow-y-auto">
                      {courseOccurrences?.map((occurrence) => {
                        const key = occurrenceKey(occurrence)
                        const alreadyScoped = scopedOccurrenceKeys.has(key)
                        return (
                          <li
                            key={key}
                            className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm"
                          >
                            <span className="min-w-0">
                              <span className="font-medium">{occurrence.acronym}</span> — {occurrence.name}
                              <span className="ml-2 text-muted-foreground">
                                {occurrence.year} · {occurrence.semester}º semestre
                              </span>
                            </span>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={alreadyScoped || pendingAction !== null}
                              isLoading={pendingAction === `grant-occurrence:${key}`}
                              onClick={() => handleGrantOccurrence(occurrence)}
                            >
                              {alreadyScoped ? 'Já atribuído' : 'Conceder'}
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
              </section>
            )}
          </div>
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
