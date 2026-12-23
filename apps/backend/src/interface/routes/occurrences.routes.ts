// Elysia is the web framework; `t` is its schema validator (like Zod).
import { Elysia, status, t } from 'elysia'

// HttpError is a custom error class; the global error handler catches it and
// returns clean JSON responses with the right status code.
import { HttpError, httpError } from '@/interface/errors/errors'

// The ports define *what* methods exist — not *how* they work.
// Imported as `type` only: the route never touches the database directly.
import type { OccurrenceRepository } from '@/domain/ports/occurrence.repository'
import type {
  ExchangePeriodsRepository,
  ExchangePeriod,
  ExchangePeriodWriteResult,
} from '@/domain/ports/exchange-period.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { ClassRepository, ClassWithSlots } from '@/domain/ports/class.repository'
import type { AdminRepository } from '@/domain/ports/admin.repository'
import type { SlotRepository } from '@/domain/ports/slot.repository'
import { isAdmin } from '@/core/auth/user'
import { createCreateExchangeOccurrencePeriod } from '@/application/use-cases/exchange/create-exchange-period'
import { createUpdateExchangeOccurrencePeriod } from '@/application/use-cases/exchange/update-exchange-occurrence-period'
import { createDeleteOccurrencePeriod } from '@/application/use-cases/exchange/delete-exchange-occurrence-period'
import type { OccurrencePeriodFailure } from '@/application/use-cases/exchange/exchange-period-common'
import { createGetExchangeMetadata } from '@/application/use-cases/exchange/get-exchange-metadata'
import type { EnsureOccurrenceClasses } from '@/application/use-cases/catalog/ensure-occurrence-classes'

import { createRequiredAuthMiddleware } from '@/interface/middleware/auth.middleware'
import { openApiModels } from '@/interface/openapi/models'
import { apiDetail } from '@/interface/openapi/operation'
import { occurrenceIdsQuerySchema, parseOccurrenceIds } from '@/interface/validators/occurrence-ids.validator'
import {
  createExchangePeriodSchema,
  exchangePeriodSchema,
  occurrenceWithUnitSchema,
  updateExchangePeriodSchema,
} from './catalog.schemas'
import { classWithSlotsSchema, occurrenceStudentSchema, slotDetailsSchema } from './users/schemas'

const occurrenceWithClassesSchema = t.Composite([
  occurrenceWithUnitSchema,
  t.Object({ classes: t.Array(classWithSlotsSchema) }),
])

const exchangeMetadataSchema = t.Composite([
  occurrenceWithClassesSchema,
  // The period open now, else the next one to open, else null.
  t.Object({ period: t.Union([exchangePeriodSchema, t.Null()]) }),
])

function presentPeriod(period: ExchangePeriod) {
  return {
    id: period.id,
    occurrenceId: period.occurrenceId,
    occurrenceYear: period.occurrenceYear,
    startsAt: period.startsAt.toISOString(),
    endsAt: period.endsAt.toISOString(),
  }
}

const toClassResponse = (classRow: ClassWithSlots) => ({
  id: classRow.id,
  name: classRow.name,
  vacancies: classRow.vacancies,
  filteredTeachers: classRow.filteredTeachers,
  slots: classRow.slots,
})

function occurrenceNotFound(occurrenceId: number) {
  return new HttpError('occurrence-not-found', `Occurrence ${occurrenceId} not found`, 404)
}

function exchangePeriodNotFound(periodId: string) {
  return new HttpError('exchange-period-not-found', `Exchange period ${periodId} not found`, 404)
}

function authorisationError(failure: OccurrencePeriodFailure, occurrenceId: number): HttpError {
  switch (failure.kind) {
    case 'forbidden':
      return httpError.forbidden()
    case 'invalid-period-range':
      return new HttpError('invalid-period-range', 'startsAt must be before endsAt', 400)
    case 'occurrence-not-found':
      return occurrenceNotFound(occurrenceId)
  }
}

function writeError(result: ExchangePeriodWriteResult, subject: string): HttpError {
  switch (result.kind) {
    case 'overlap':
      return new HttpError('exchange-period-overlap', `Exchange period for ${subject} overlaps another period`, 409)
    case 'not-found':
      return exchangePeriodNotFound(subject)
    case 'pending-requests':
      return new HttpError(
        'exchange-period-has-pending-requests',
        `Exchange period for ${subject} has pending enrollment requests`,
        409,
      )
    default:
      return httpError.internal()
  }
}

function periodUseCases(repositories: OccurrenceRepositories) {
  const deps = {
    admins: repositories.adminRepository,
    occurrences: repositories.occurrenceRepository,
    periods: repositories.exchangePeriodsRepository,
  }

  return {
    create: createCreateExchangeOccurrencePeriod(deps),
    update: createUpdateExchangeOccurrencePeriod(deps),
    remove: createDeleteOccurrencePeriod(deps),
  }
}

// Occurrences are the concrete (course unit, course, academic year) tuples —
// the place where a course unit is actually taught. The read routes expose
// the occurrence, its exchange periods, its classes, its schedule slots, and
// its enrolled-student roster; the write routes let a scoped admin manage
// those periods.
//
// All routes are behind a session (`?`): anonymous callers get a 401 before the
// handler runs. Write routes additionally require an admin role and a scope
// row for the occurrence or course they address. `semester` is validated as
// `t.Integer({ minimum: 1, maximum: 2 })` so the incoming URL string is coerced
// to a number and range-checked before the handler runs — values outside {1, 2}
// are rejected with a 422.

// Elysia does not propagate a parent instance's `decorate` types into a
// standalone plugin, so the dependency is declared on the instance's own type.
// `use()` still merges the parent's decoration at runtime.
// This tells TypeScript: "this plugin expects `occurrenceRepository` to be
// available on the Elysia context."
type OccurrenceRepositories = {
  classRepository: ClassRepository
  slotRepository: SlotRepository
  occurrenceRepository: OccurrenceRepository
  exchangePeriodsRepository: ExchangePeriodsRepository
  adminRepository: AdminRepository
}

type OccurrenceDependencies = {
  decorator: {
    repositories: OccurrenceRepositories
  }
  store: {}
  derive: {}
  resolve: {}
}

const COLD_REFRESH_WAIT_MS = 10_000
const COLD_REFRESH_POLL_MS = 250
const TIMED_OUT = Symbol('refresh-wait-timeout')

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function waitForRefresh<T>(refresh: Promise<T>, deadline: number): Promise<T | typeof TIMED_OUT> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) return TIMED_OUT

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      refresh,
      new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), remaining)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export type OccurrenceRoutesDeps = {
  sessions: SessionRepository
  classesRefresh?: EnsureOccurrenceClasses
  classesRefreshWaitMs?: number
}

export const occurrenceRoutes = ({
  sessions,
  classesRefresh,
  classesRefreshWaitMs = COLD_REFRESH_WAIT_MS,
}: OccurrenceRoutesDeps) =>
  new Elysia<'/v1/occurrences', OccurrenceDependencies>({ prefix: '/v1/occurrences' })
    .use(createRequiredAuthMiddleware({ resolveSession: sessions.resolve }))
    // Error responses below reference a named model. Elysia resolves model
    // names per-instance, so it must be registered here too — the app-level
    // registration in `openapiPlugin` is only visible when `use()`d as a parent
    // (and it is skipped entirely in production).
    .model(openApiModels)
    .get(
      '/hashes',
      async ({ repositories, query }) => {
        const hashes = await repositories.occurrenceRepository.findHashesByIds(parseOccurrenceIds(query.ids))
        return hashes.map(({ id, year, hash }) => ({ occurrenceId: id, year, hash }))
      },
      {
        // Eden sends array-typed query values as repeated keys. Expose one
        // comma-separated string and parse it with the shared validator above.
        query: t.Object({ ids: occurrenceIdsQuerySchema }),
        response: {
          200: t.Array(t.Object({ occurrenceId: t.Integer(), year: t.Integer(), hash: t.String() })),
          401: 'ApiError',
          422: 'ApiError',
        },
        detail: apiDetail({
          tag: 'occurrences',
          summary: 'List hashes for occurrence IDs',
          operationId: 'listOccurrenceHashes',
        }),
      },
    )
    // GET /v1/occurrences/587177?year=2025
    // Returns a single occurrence enriched with its course unit's name,
    // acronym, and curricular year. `year` is required because the occurrence id alone is not
    // unique — Sigarra reuses the same id across academic years, so the real
    // key is the composite `(id, year)`. An unknown (id, year) pair throws
    // HttpError → 404.
    .get(
      '/:id',
      async ({ repositories, params, query }) => {
        const occurrence = await repositories.occurrenceRepository.findById(params.id, query.year)
        if (!occurrence) throw new HttpError('occurrence-not-found', `Occurrence ${params.id} not found`, 404)

        return occurrence
      },
      {
        response: { 200: occurrenceWithUnitSchema, 404: 'ApiError' },
        params: t.Object({ id: t.Integer() }),
        query: t.Object({ year: t.Integer() }),
        detail: apiDetail({ tag: 'occurrences', summary: 'Get one occurrence', operationId: 'getOccurrence' }),
      },
    )
    // GET /v1/occurrences/587177/periods?year=2025
    // Returns the exchange periods of one occurrence, ordered by `startsAt`.
    // Sigarra can reuse the same id across academic years, so the real key
    // is (id, year). An unknown (id, year) pair is a 404;
    // An occurrence that exists but has no periods returns `[]`.
    .get(
      '/:id/periods',
      async ({ repositories, params, query }) => {
        const occurrence = await repositories.occurrenceRepository.findById(params.id, query.year)
        if (!occurrence) throw new HttpError('occurrence-not-found', `Occurrence ${params.id} not found`, 404)

        const periods = await repositories.exchangePeriodsRepository.findByOccurrence(params.id, query.year)
        return periods.map((period) => ({
          ...period,
          startsAt: period.startsAt.toISOString(),
          endsAt: period.endsAt.toISOString(),
        }))
      },
      {
        response: { 200: t.Array(exchangePeriodSchema), 404: 'ApiError' },
        params: t.Object({ id: t.Integer() }),
        query: t.Object({ year: t.Integer() }),
        detail: apiDetail({
          tag: 'exchange-periods',
          summary: 'List exchange periods',
          operationId: 'listOccurrencePeriods',
        }),
      },
    )
    .get(
      '/:id/classes',
      async ({ repositories, params, query }) => {
        let occurrence = await repositories.occurrenceRepository.findById(params.id, query.year)
        if (!occurrence) throw new HttpError('occurrence-not-found', `Occurrence ${params.id} not found`, 404)

        let classes = await repositories.classRepository.findByOccurrence(params.id, query.year)
        if (classesRefresh) {
          const startRefresh = () =>
            classesRefresh({ id: params.id, year: query.year }).catch((error) => {
              console.warn(`Class refresh failed for occurrence ${params.id}/${query.year}:`, error)
              return null
            })

          if (classes.length === 0) {
            const deadline = Date.now() + classesRefreshWaitMs
            for (;;) {
              const result = await waitForRefresh(startRefresh(), deadline)
              if (result === TIMED_OUT || result?.status !== 'busy') break

              const remaining = deadline - Date.now()
              if (remaining <= 0) break
              await delay(Math.min(COLD_REFRESH_POLL_MS, remaining))
            }

            const refreshedOccurrence = await repositories.occurrenceRepository.findById(params.id, query.year)
            if (!refreshedOccurrence)
              throw new HttpError('occurrence-not-found', `Occurrence ${params.id} not found`, 404)
            occurrence = refreshedOccurrence
            classes = await repositories.classRepository.findByOccurrence(params.id, query.year)
          } else {
            void startRefresh()
          }
        }

        return {
          ...occurrence,
          classes: classes.map(toClassResponse),
        }
      },
      {
        response: { 200: occurrenceWithClassesSchema, 404: 'ApiError' },
        params: t.Object({ id: t.Integer() }),
        query: t.Object({ year: t.Integer() }),
        detail: apiDetail({
          tag: 'occurrences',
          summary: 'Get occurrence with classes',
          operationId: 'getOccurrenceWithClasses',
        }),
      },
    )
    // GET /v1/occurrences/587177/students?year=2025
    // The student-facing roster behind the direct-exchange picker: every
    // student enrolled in a class of this occurrence, with the class they are
    // in. The caller is omitted so a student cannot exchange with themselves.
    // Any signed-in user may read it, matching the legacy exchange metadata;
    // an existing occurrence with no enrollments answers `[]`, and an unknown
    // (id, year) pair is a 404.
    .get(
      '/:id/students',
      async ({ repositories, user, params, query }) => {
        if (!user) throw httpError.unauthorized()

        const occurrence = await repositories.occurrenceRepository.findById(params.id, query.year)
        if (!occurrence) throw occurrenceNotFound(params.id)

        return repositories.classRepository.findStudentsByOccurrence(params.id, query.year, {
          excludeUserId: user.id,
        })
      },
      {
        response: { 200: t.Array(occurrenceStudentSchema), 401: 'ApiError', 404: 'ApiError' },
        params: t.Object({ id: t.Integer() }),
        query: t.Object({ year: t.Integer() }),
        detail: apiDetail({
          tag: 'occurrences',
          summary: 'List students enrolled in the occurrence',
          operationId: 'listOccurrenceStudents',
        }),
      },
    )
    .post(
      '/:id/periods',
      async ({ repositories, user, params, query, body }) => {
        if (!user) throw httpError.unauthorized()
        if (!isAdmin(user)) throw httpError.forbidden()

        const result = await periodUseCases(repositories).create({
          user,
          occurrenceId: params.id,
          occurrenceYear: query.year,
          startsAt: new Date(body.startsAt),
          endsAt: new Date(body.endsAt),
        })

        switch (result.kind) {
          case 'forbidden':
          case 'invalid-period-range':
          case 'occurrence-not-found':
            throw authorisationError(result, params.id)
          case 'not-found':
            throw occurrenceNotFound(params.id)
          case 'overlap':
          case 'pending-requests':
            throw writeError(result, String(params.id))
          case 'created':
            break
        }

        return status(201, presentPeriod(result.period))
      },
      {
        params: t.Object({ id: t.Integer() }),
        query: t.Object({ year: t.Integer() }),
        body: createExchangePeriodSchema,
        response: {
          201: exchangePeriodSchema,
          400: 'ApiError',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchange-periods',
          summary: 'Create an exchange period',
          operationId: 'createOccurrencePeriod',
        }),
      },
    )
    .put(
      '/:id/periods/:periodId',
      async ({ repositories, user, params, body }) => {
        if (!user) throw httpError.unauthorized()
        if (!isAdmin(user)) throw httpError.forbidden()

        const period = await repositories.exchangePeriodsRepository.findById(params.periodId)
        if (!period || period.occurrenceId !== params.id) throw exchangePeriodNotFound(params.periodId)

        const result = await periodUseCases(repositories).update({
          user,
          occurrenceId: params.id,
          occurrenceYear: period.occurrenceYear,
          periodId: params.periodId,
          startsAt: new Date(body.startsAt),
          endsAt: new Date(body.endsAt),
        })

        switch (result.kind) {
          case 'forbidden':
          case 'invalid-period-range':
          case 'occurrence-not-found':
            throw authorisationError(result, params.id)
          case 'overlap':
          case 'not-found':
          case 'pending-requests':
            throw writeError(result, params.periodId)
          case 'updated':
            break
        }

        return presentPeriod(result.period)
      },
      {
        params: t.Object({ id: t.Integer(), periodId: t.String() }),
        body: updateExchangePeriodSchema,
        response: {
          200: exchangePeriodSchema,
          400: 'ApiError',
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchange-periods',
          summary: 'Update an exchange period',
          operationId: 'updateOccurrencePeriod',
        }),
      },
    )
    .delete(
      '/:id/periods/:periodId',
      async ({ repositories, user, params }) => {
        if (!user) throw httpError.unauthorized()
        if (!isAdmin(user)) throw httpError.forbidden()

        const period = await repositories.exchangePeriodsRepository.findById(params.periodId)
        if (!period || period.occurrenceId !== params.id) throw exchangePeriodNotFound(params.periodId)

        const result = await periodUseCases(repositories).remove({
          user,
          occurrenceId: params.id,
          occurrenceYear: period.occurrenceYear,
          periodId: params.periodId,
        })

        switch (result.kind) {
          case 'forbidden':
          case 'invalid-period-range':
          case 'occurrence-not-found':
            throw authorisationError(result, params.id)
          case 'overlap':
          case 'not-found':
          case 'pending-requests':
            throw writeError(result, params.periodId)
          case 'deleted':
            break
        }

        return status(204)
      },
      {
        params: t.Object({ id: t.Integer(), periodId: t.String() }),
        response: {
          204: t.Void(),
          401: 'ApiError',
          403: 'ApiError',
          404: 'ApiError',
          409: 'ApiError',
        },
        detail: apiDetail({
          tag: 'exchange-periods',
          summary: 'Delete an exchange period',
          operationId: 'deleteOccurrencePeriod',
        }),
      },
    )
    .get(
      '/:id/slots',
      async ({ repositories, params, query }) => {
        const occurrence = await repositories.occurrenceRepository.findById(params.id, query.year)
        if (!occurrence) throw new HttpError('occurrence-not-found', `Occurrence ${params.id} not found`, 404)

        return repositories.slotRepository.findByOccurrence(params.id, query.year)
      },
      {
        response: { 200: t.Array(slotDetailsSchema), 404: 'ApiError' },
        params: t.Object({ id: t.Integer() }),
        query: t.Object({ year: t.Integer() }),
        detail: apiDetail({
          tag: 'occurrences',
          summary: 'List occurrence schedule slots',
          operationId: 'listOccurrenceSlots',
        }),
      },
    )
    // GET /v1/occurrences/587177/exchange-metadata?year=2025
    // What an exchange request card renders: the occurrence with its course
    // unit, its classes (so the card can name fromClassId/toClassId), and the
    // relevant exchange period. Unknown (id, year) is a 404.
    .get(
      '/:id/exchange-metadata',
      async ({ repositories, params, query }) => {
        const getExchangeMetadata = createGetExchangeMetadata({
          occurrences: repositories.occurrenceRepository,
          classes: repositories.classRepository,
          periods: repositories.exchangePeriodsRepository,
        })
        const metadata = await getExchangeMetadata(params.id, query.year)
        if (!metadata) throw occurrenceNotFound(params.id)

        return {
          ...metadata.occurrence,
          classes: metadata.classes.map(toClassResponse),
          period: metadata.period ? presentPeriod(metadata.period) : null,
        }
      },
      {
        response: { 200: exchangeMetadataSchema, 404: 'ApiError' },
        params: t.Object({ id: t.Integer() }),
        query: t.Object({ year: t.Integer() }),
        detail: apiDetail({
          tag: 'occurrences',
          summary: 'Get exchange request card metadata',
          operationId: 'getOccurrenceExchangeMetadata',
        }),
      },
    )
