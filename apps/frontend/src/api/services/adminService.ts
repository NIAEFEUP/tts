import { client } from '@/api/client'
import { edenErrorMessage, readEdenError } from '../errors'

type AdminCourse = NonNullable<Awaited<ReturnType<typeof client.v1.admin.courses.get>>['data']>[number]
type AdminOccurrence = NonNullable<Awaited<ReturnType<typeof client.v1.admin.occurrences.get>>['data']>[number]
type AdminUserPage = NonNullable<Awaited<ReturnType<typeof client.v1.admin.users.get>>['data']>
type AdminUserListItem = AdminUserPage['users'][number]
type AdminUser = Omit<AdminUserListItem, 'scopeCounts'>
type AdminRole = AdminUser['role']
type AdminUserScopes = NonNullable<
  Awaited<ReturnType<ReturnType<typeof client.v1.admin.users>['scopes']['get']>>['data']
>
type AdminChangePage = NonNullable<Awaited<ReturnType<typeof client.v1.admin.changes.get>>['data']>
type AdminChange = AdminChangePage['changes'][number]
type AdminChangeKind = AdminChange['kind']
type AdminChangeAction = Extract<AdminChange, { kind: 'COURSE_SCOPE' }>['action']
type AdminExchangePage = NonNullable<Awaited<ReturnType<typeof client.v1.admin.exchanges.get>>['data']>
type AdminExchangeListItem = AdminExchangePage['requests'][number]
type AdminExchangeCycleSummary = NonNullable<AdminExchangeListItem['cycle']>
type AdminExchangeStatistics = NonNullable<Awaited<ReturnType<typeof client.v1.admin.exchanges.statistics.get>>['data']>
type AdminExchangeType = AdminExchangeListItem['type']
type AdminExchangeState = AdminExchangeCycleSummary['adminState']
type AdminExchangeAction = 'accept' | 'reject' | 'awaiting-information'
type AdminEnrollmentRequestPage = NonNullable<
  Awaited<ReturnType<(typeof client.v1.admin)['enrollment-requests']['get']>>['data']
>
type AdminEnrollmentRequestListItem = AdminEnrollmentRequestPage['requests'][number]
type AdminEnrollmentRequest = Omit<AdminEnrollmentRequestListItem, 'canDecide'>
type AdminEnrollmentState = AdminEnrollmentRequest['adminState']
type AdminEnrollmentStatus = AdminEnrollmentRequest['status']
type CatalogCourseOccurrence = NonNullable<
  Awaited<ReturnType<ReturnType<typeof client.v1.courses>['occurrences']['get']>>['data']
>[number]

const USER_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'A sua sessão expirou. Inicie sessão novamente.',
  forbidden: 'Não tem permissão para gerir utilizadores.',
  'user-not-found': 'Utilizador não encontrado.',
  'validation-error': 'Os dados enviados não são válidos.',
}

const ROLE_ERROR_MESSAGES: Record<string, string> = {
  ...USER_ERROR_MESSAGES,
  'cannot-change-own-role': 'Não é possível alterar a sua própria função.',
  'role-unchanged': 'O utilizador já tem essa função.',
  'last-superuser': 'Não é possível despromover o último superuser.',
}

const SCOPE_ERROR_MESSAGES: Record<string, string> = {
  ...USER_ERROR_MESSAGES,
  'user-not-admin': 'Este utilizador não é admin. Altere primeiro a função para Admin ou Superuser.',
  'course-not-found': 'O curso selecionado já não existe.',
  'occurrence-not-found': 'A unidade curricular selecionada já não existe.',
}

const ACTIVITY_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'A sua sessão expirou. Inicie sessão novamente.',
  forbidden: 'Não tem permissão para ver a atividade.',
  'validation-error': 'Os filtros de atividade não são válidos.',
}

export const ACTIVITY_LOAD_ERROR_MESSAGE = 'Erro ao carregar a atividade.'

export class ActivityAuthorizationError extends Error {
  readonly code: 'unauthorized' | 'forbidden'

  constructor(code: 'unauthorized' | 'forbidden', message: string) {
    super(message)
    this.name = 'ActivityAuthorizationError'
    this.code = code
  }
}

export const isActivityAuthorizationError = (error: unknown): error is ActivityAuthorizationError =>
  error instanceof ActivityAuthorizationError

const ADMIN_EXCHANGE_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'A sua sessão expirou. Inicie sessão novamente.',
  forbidden: 'Não tem permissão para gerir este pedido.',
  'not-found': 'Este pedido já não existe.',
  'admin-state-final': 'Este pedido já foi decidido.',
  'no-pending-cycle': 'Este pedido não tem uma troca pendente para decidir.',
  'claim-changed': 'A troca mudou entretanto. Atualize a página e tente novamente.',
  'invalid-items': 'A troca já não é válida: um dos participantes deixou de estar inscrito na turma que oferece.',
  'not-urgent': 'Só pedidos urgentes podem ser atribuídos a um estudante.',
  'already-claimed': 'Este pedido já foi atribuído ou reclamado.',
  'offer-not-open': 'Este pedido já não está aberto.',
  'creator-not-enrolled': 'O criador do pedido já não está inscrito na turma que oferece.',
  'own-offer': 'Não é possível atribuir um pedido ao próprio criador.',
  'not-enrolled': 'O estudante não está inscrito na turma pedida.',
  'invalid-permutation': 'A troca não é válida.',
  'invalid-active-states': 'Os estados de filtro selecionados não são válidos.',
  'validation-error': 'Os dados enviados não são válidos.',
}

const ADMIN_ENROLLMENT_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'A sua sessão expirou. Inicie sessão novamente.',
  forbidden: 'Não tem permissão para gerir todas as unidades curriculares deste pedido.',
  'enrollment-request-not-found': 'Este pedido já não existe.',
  'enrollment-request-not-pending': 'Este pedido já foi decidido ou cancelado.',
  'occurrence-has-no-classes': 'Uma das unidades curriculares do pedido não tem turmas.',
  'schedule-classes-not-found':
    'O horário do estudante no Sigarra tem turmas que não existem no catálogo. Sincronize o catálogo e tente novamente.',
  'schedule-sync-failed': 'Não foi possível carregar o horário do estudante do Sigarra. Tente novamente mais tarde.',
  'invalid-active-states': 'Os estados de filtro selecionados não são válidos.',
  'validation-error': 'Os dados enviados não são válidos.',
}

type AdminExchangeScopeFilters = {
  activeCourse?: number
  activeCurricularYear?: number
  activeStates?: Array<AdminExchangeState>
}

type AdminExchangeListFilters = AdminExchangeScopeFilters & {
  status?: AdminExchangeListItem['status']
  adminState?: AdminExchangeState
}

const toScopeQuery = ({ activeCourse, activeCurricularYear, activeStates }: AdminExchangeScopeFilters) => ({
  ...(activeCourse !== undefined ? { activeCourse } : {}),
  ...(activeCurricularYear !== undefined ? { activeCurricularYear } : {}),
  ...(activeStates?.length ? { activeStates: activeStates.join(',') } : {}),
})

/** Scoped exchange offers — `GET /v1/admin/exchanges`. */
const listExchanges = async ({
  type,
  page,
  pageSize,
  activeCourse,
  activeCurricularYear,
  activeStates,
  status,
  adminState,
}: AdminExchangeListFilters & {
  type?: AdminExchangeType
  page: number
  pageSize: number
}): Promise<AdminExchangePage> => {
  const { data, error } = await client.v1.admin.exchanges.get({
    query: {
      page,
      page_size: pageSize,
      ...toScopeQuery({ activeCourse, activeCurricularYear, activeStates }),
      ...(type ? { type } : {}),
      ...(status ? { status } : {}),
      ...(adminState ? { adminState } : {}),
    },
  })

  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao carregar os pedidos de troca.', ADMIN_EXCHANGE_ERROR_MESSAGES))
  return data
}

/**
 * Scoped marketplace offers for the admin panel. The dedicated
 * `/admin/exchanges/marketplace` route has a thinner payload (no cycle summary
 * or message), so this reuses the list endpoint with `type=MARKETPLACE` and
 * keeps every admin tab on one response shape.
 */
const listMarketplaceExchanges = async ({
  page,
  pageSize,
  activeCourse,
  activeCurricularYear,
  activeStates,
  status,
}: AdminExchangeListFilters & { page: number; pageSize: number }): Promise<AdminExchangePage> =>
  listExchanges({
    type: 'MARKETPLACE',
    page,
    pageSize,
    activeCourse,
    activeCurricularYear,
    activeStates,
    status,
  })

/** Dashboard counts — `GET /v1/admin/exchanges/statistics`. */
const getExchangeStatistics = async (): Promise<AdminExchangeStatistics> => {
  const { data, error } = await client.v1.admin.exchanges.statistics.get()
  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao carregar as estatísticas.', ADMIN_EXCHANGE_ERROR_MESSAGES))
  return data
}

/** One offer with its cycle items (used to expand direct exchanges) — `GET /v1/exchanges/:id`. */
const getExchangeOffer = async (id: string) => {
  const { data, error } = await client.v1.exchanges({ id }).get()
  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao carregar o pedido de troca.', ADMIN_EXCHANGE_ERROR_MESSAGES))
  return data
}

/** Records an admin decision on the reviewed cycle — `POST /v1/admin/exchanges/:id/:action?cycleId=`. */
const decideExchange = async (id: string, action: AdminExchangeAction, cycleId: string) => {
  const route = client.v1.admin.exchanges({ id })
  const { data, error } =
    action === 'accept'
      ? await route.accept.post(undefined, { query: { cycleId } })
      : action === 'reject'
        ? await route.reject.post(undefined, { query: { cycleId } })
        : await route['awaiting-information'].post(undefined, { query: { cycleId } })

  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao atualizar o pedido de troca.', ADMIN_EXCHANGE_ERROR_MESSAGES))
  return data
}

/** Assigns an URGENT offer to a student — `POST /v1/admin/exchanges/:id/assign`. */
const assignUrgentExchange = async (id: string, studentId: string) => {
  const { data, error } = await client.v1.admin.exchanges({ id }).assign.post({ studentId })
  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao atribuir o pedido urgente.', ADMIN_EXCHANGE_ERROR_MESSAGES))
  return data
}

/** Scoped enrollment requests — `GET /v1/admin/enrollment-requests`. */
const getEnrollmentRequests = async ({
  page,
  pageSize,
  ...filters
}: AdminExchangeScopeFilters & { page: number; pageSize: number }): Promise<AdminEnrollmentRequestPage> => {
  const { data, error } = await client.v1.admin['enrollment-requests'].get({
    query: { page, page_size: pageSize, ...toScopeQuery(filters) },
  })
  if (error)
    throw new Error(
      edenErrorMessage(error, 'Erro ao carregar os pedidos de inscrição.', ADMIN_ENROLLMENT_ERROR_MESSAGES),
    )
  return data
}

/** Applies every option to the student's schedule — `POST /v1/admin/enrollment-requests/:id/accept`. */
const acceptEnrollmentRequest = async (id: string): Promise<AdminEnrollmentRequest> => {
  const { data, error } = await client.v1.admin['enrollment-requests']({ id }).accept.post()
  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao aceitar o pedido de inscrição.', ADMIN_ENROLLMENT_ERROR_MESSAGES))
  return data
}

/** Final, leaves the schedule unchanged — `POST /v1/admin/enrollment-requests/:id/reject`. */
const rejectEnrollmentRequest = async (id: string): Promise<AdminEnrollmentRequest> => {
  const { data, error } = await client.v1.admin['enrollment-requests']({ id }).reject.post()
  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao rejeitar o pedido de inscrição.', ADMIN_ENROLLMENT_ERROR_MESSAGES))
  return data
}

/** Paginated existing users — `GET /v1/admin/users`. */
const listUsers = async ({
  page,
  pageSize,
  search,
  roles,
}: {
  page: number
  pageSize: number
  search?: string
  roles?: AdminRole[]
}): Promise<AdminUserPage> => {
  const { data, error } = await client.v1.admin.users.get({
    query: {
      page,
      page_size: pageSize,
      ...(search ? { search } : {}),
      ...(roles?.length ? { roles: roles.join(',') } : {}),
    },
  })

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar utilizadores.', USER_ERROR_MESSAGES))
  return data
}

/** Global audit trail across users — `GET /v1/admin/changes`. */
const listAllChanges = async ({
  page,
  pageSize,
  userId,
  changedById,
  kind,
  action,
}: {
  page: number
  pageSize: number
  userId?: string
  changedById?: string
  kind?: AdminChangeKind[]
  action?: AdminChangeAction
}): Promise<AdminChangePage> => {
  const { data, error } = await client.v1.admin.changes.get({
    query: {
      page,
      page_size: pageSize,
      ...(userId ? { userId } : {}),
      ...(changedById ? { changedById } : {}),
      ...(kind?.length ? { kind: kind.join(',') } : {}),
      ...(action ? { action } : {}),
    },
  })

  if (error) {
    const message = edenErrorMessage(error, ACTIVITY_LOAD_ERROR_MESSAGE, ACTIVITY_ERROR_MESSAGES)
    const code = readEdenError(error)?.code
    if (code === 'unauthorized' || code === 'forbidden') {
      throw new ActivityAuthorizationError(code, message)
    }
    throw new Error(message)
  }
  return data
}

/** Changes a user's global role — `PATCH /v1/admin/users/:id/role`. */
const changeUserRole = async (userId: string, role: AdminRole): Promise<AdminUser> => {
  const { data, error } = await client.v1.admin.users({ id: userId }).role.patch({ role })

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao alterar a função do utilizador.', ROLE_ERROR_MESSAGES))
  return data
}

/** Courses and occurrences scoped to a user — `GET /v1/admin/users/:id/scopes`. */
const getUserScopes = async (userId: string): Promise<AdminUserScopes> => {
  const { data, error } = await client.v1.admin.users({ id: userId }).scopes.get()

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar os escopos do utilizador.', USER_ERROR_MESSAGES))
  return data
}

/** Grants a user admin scope over a course — `PUT /v1/admin/users/:id/courses/:courseId`. */
const grantCourseScope = async (userId: string, courseId: number): Promise<void> => {
  const { error } = await client.v1.admin.users({ id: userId }).courses({ courseId }).put()

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao conceder o escopo do curso.', SCOPE_ERROR_MESSAGES))
}

/** Revokes a user's admin scope over a course — `DELETE /v1/admin/users/:id/courses/:courseId`. */
const revokeCourseScope = async (userId: string, courseId: number): Promise<void> => {
  const { error } = await client.v1.admin.users({ id: userId }).courses({ courseId }).delete()

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao revogar o escopo do curso.', SCOPE_ERROR_MESSAGES))
}

/** Grants a user admin scope over an occurrence — `PUT /v1/admin/users/:id/occurrences/:occurrenceId/:occurrenceYear`. */
const grantOccurrenceScope = async (userId: string, occurrenceId: number, occurrenceYear: number): Promise<void> => {
  const { error } = await client.v1.admin.users({ id: userId }).occurrences({ occurrenceId })({ occurrenceYear }).put()

  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao conceder o escopo da unidade curricular.', SCOPE_ERROR_MESSAGES))
}

/** Revokes a user's admin scope over an occurrence — `DELETE /v1/admin/users/:id/occurrences/:occurrenceId/:occurrenceYear`. */
const revokeOccurrenceScope = async (userId: string, occurrenceId: number, occurrenceYear: number): Promise<void> => {
  const { error } = await client.v1.admin
    .users({ id: userId })
    .occurrences({ occurrenceId })({ occurrenceYear })
    .delete()

  if (error)
    throw new Error(edenErrorMessage(error, 'Erro ao revogar o escopo da unidade curricular.', SCOPE_ERROR_MESSAGES))
}

/** Every occurrence of a course across academic years and semesters — `GET /v1/courses/:id/occurrences`. */
const listCourseOccurrences = async (courseId: number): Promise<CatalogCourseOccurrence[]> => {
  const { data, error } = await client.v1.courses({ id: courseId }).occurrences.get()

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar as unidades curriculares do curso.'))
  return data
}

/** The wire payload every exchange-period write sends. */
type PeriodRange = {
  startsAt: Date
  endsAt: Date
}

/**
 * Courses the signed-in admin manages — `GET /v1/admin/courses`.
 * Ordered by acronym; an admin with no scope gets an empty list.
 */
const getCourses = async (): Promise<AdminCourse[]> => {
  const { data, error } = await client.v1.admin.courses.get()
  if (error) throw error
  return data
}

/**
 * Occurrences the signed-in admin manages — `GET /v1/admin/occurrences`.
 * Ordered by year (newest first) then id; an admin with no scope gets an empty list.
 */
const getOccurrences = async (): Promise<AdminOccurrence[]> => {
  const { data, error } = await client.v1.admin.occurrences.get()
  if (error) throw error
  return data
}

/**
 * Opens one period for a single occurrence — `POST /v1/occurrences/:id/periods`.
 * Occurrences are keyed by `(id, year)`, so the year travels as a query param.
 */
const createPeriod = async (occurrence: { id: number; year: number }, { startsAt, endsAt }: PeriodRange) => {
  const { data, error } = await client.v1
    .occurrences({ id: occurrence.id })
    .periods.post(
      { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
      { query: { year: occurrence.year } },
    )

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao adicionar período.'))
  return data
}

/**
 * Updates a single period — `PUT /v1/occurrences/:id/periods/:periodId`.
 * `occurrenceId` is the occurrence the period belongs to, not a shared window id.
 */
const updatePeriod = async (occurrenceId: number, periodId: string, { startsAt, endsAt }: PeriodRange) => {
  const { data, error } = await client.v1
    .occurrences({ id: occurrenceId })
    .periods({ periodId })
    .put({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })

  if (error)
    throw new Error(
      edenErrorMessage(error, 'Erro ao atualizar período.', {
        'exchange-period-has-pending-requests':
          'Não é possível alterar este período porque existem pedidos de troca pendentes. O novo intervalo tem de incluir esses pedidos.',
      }),
    )
  return data
}

/**
 * Removes a single period — `DELETE /v1/occurrences/:id/periods/:periodId`.
 * `occurrenceId` is the occurrence the period belongs to, not a shared window id.
 */
const deletePeriod = async (occurrenceId: number, periodId: string) => {
  const { error } = await client.v1.occurrences({ id: occurrenceId }).periods({ periodId }).delete()

  if (error)
    throw new Error(
      edenErrorMessage(error, 'Erro ao remover período.', {
        'exchange-period-has-pending-requests':
          'Não é possível remover este período porque existem pedidos de troca pendentes.',
      }),
    )
}

/**
 * Opens a window for every occurrence of a course — `POST /v1/courses/:id/periods`.
 * The backend fans the window out into one period row per occurrence.
 */
const createCoursePeriod = async (courseId: number, { startsAt, endsAt }: PeriodRange) => {
  const { data, error } = await client.v1
    .courses({ id: courseId })
    .periods.post({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })

  if (error) throw new Error(edenErrorMessage(error, 'Erro ao adicionar período.'))
  return data
}

const adminService = {
  getCourses,
  getOccurrences,
  createPeriod,
  updatePeriod,
  deletePeriod,
  createCoursePeriod,
  listExchanges,
  listMarketplaceExchanges,
  getExchangeStatistics,
  getExchangeOffer,
  decideExchange,
  assignUrgentExchange,
  getEnrollmentRequests,
  acceptEnrollmentRequest,
  rejectEnrollmentRequest,
  listUsers,
  listAllChanges,
  changeUserRole,
  getUserScopes,
  grantCourseScope,
  revokeCourseScope,
  grantOccurrenceScope,
  revokeOccurrenceScope,
  listCourseOccurrences,
}

export type {
  AdminChange,
  AdminChangeAction,
  AdminChangeKind,
  AdminChangePage,
  AdminCourse,
  AdminEnrollmentRequest,
  AdminEnrollmentRequestListItem,
  AdminEnrollmentRequestPage,
  AdminEnrollmentState,
  AdminEnrollmentStatus,
  AdminExchangeAction,
  AdminExchangeCycleSummary,
  AdminExchangeListItem,
  AdminExchangePage,
  AdminExchangeState,
  AdminExchangeStatistics,
  AdminExchangeType,
  AdminOccurrence,
  AdminRole,
  AdminUser,
  AdminUserListItem,
  AdminUserPage,
  AdminUserScopes,
  CatalogCourseOccurrence,
}
export default adminService
