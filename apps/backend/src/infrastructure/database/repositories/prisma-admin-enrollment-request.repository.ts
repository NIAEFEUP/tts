import { and } from '@prisma/orm-postgres/orm-client'

import type {
  AdminEnrollmentDecisionWrite,
  AdminEnrollmentRequest,
  AdminEnrollmentRequestDecision,
  AdminEnrollmentRequestFilters,
  AdminEnrollmentRequestPage,
  AdminEnrollmentRequestRepository,
} from '@/domain/ports/admin-enrollment-request.repository'
import { isDecidableAdminEnrollmentRequest } from '@/domain/ports/admin-enrollment-request.repository'
import type { EnrollmentRequest } from '@/domain/ports/enrollment-request.repository'
import { summariseEnrollmentRequest } from '@/domain/services/enrollment-request-state'
import type { Db } from '@/infrastructure/database/prisma'
import { REQUEST_COLUMNS, loadEnrollmentRequests, type RequestRow } from './prisma-enrollment-request.utils'

type OrmClient = { orm: Db['orm'] }

// Adds the student name, one query for the whole page.
async function withUserNames(client: OrmClient, requests: EnrollmentRequest[]): Promise<AdminEnrollmentRequest[]> {
  if (requests.length === 0) return []
  const userIds = [...new Set(requests.map((request) => request.userId))]
  const users = await client.orm.public.User.where((user) => user.id.in(userIds)).all()
  const namesById = new Map(users.map((user) => [user.id, user.name] as const))
  return requests.map((request) => {
    const userName = namesById.get(request.userId)
    if (userName === undefined) throw new Error(`User ${request.userId} not found`)
    return { ...request, userName }
  })
}

async function hydrate(client: OrmClient, rows: RequestRow[]): Promise<AdminEnrollmentRequest[]> {
  return withUserNames(client, await loadEnrollmentRequests(client, rows))
}

async function hydrateOne(client: OrmClient, id: string): Promise<AdminEnrollmentRequest> {
  const row = await client.orm.public.EnrollmentRequest.where({ id })
    .select(...REQUEST_COLUMNS)
    .first()
  if (!row) throw new Error(`Enrollment request ${id} not found`)
  const [request] = await hydrate(client, [row])
  if (!request) throw new Error(`Enrollment request ${id} could not be hydrated`)
  return request
}

export function createPrismaAdminEnrollmentRequestRepository({ db }: { db: Db }): AdminEnrollmentRequestRepository {
  return {
    async findForAdmin(
      adminUserId,
      filters: AdminEnrollmentRequestFilters,
      canDecideAnywhere = false,
    ): Promise<AdminEnrollmentRequestPage> {
      // Captured as consts so the narrowing survives into the ORM callbacks below.
      const { activeCourse, activeCurricularYear } = filters

      // A request is in scope when at least one of its options belongs to an
      // occurrence this admin manages. That predicate runs in the database, so
      // the same definition also drives the count and the page. `occurrence` is
      // a to-one relation, so it is tested with `some` (the single row matches).
      // A SUPERUSER has no scope to check, so they see every request.
      const query = db.orm.public.EnrollmentRequest.where((request) => {
        const predicates = [
          // Withdrawn requests are not for the admin to decide, so they are not listed.
          request.status.neq('CANCELLED'),
        ]

        if (!canDecideAnywhere) {
          predicates.push(
            request.options.some((option) =>
              option.occurrence.some((occurrence) => occurrence.admins.some((admin) => admin.userId.eq(adminUserId))),
            ),
          )
        }

        if (filters.activeStates?.length) predicates.push(request.adminState.in(filters.activeStates))

        if (activeCourse !== undefined || activeCurricularYear !== undefined) {
          predicates.push(
            request.options.some((option) =>
              option.occurrence.some((occurrence) => {
                // Course and curricular year have to match the same occurrence,
                // and that occurrence has to be inside my scope (unless I can
                // decide anywhere).
                const scopePredicate = canDecideAnywhere
                  ? []
                  : [occurrence.admins.some((admin) => admin.userId.eq(adminUserId))]
                const coursePredicate = activeCourse === undefined ? [] : [occurrence.courseId.eq(activeCourse)]
                const yearPredicate =
                  activeCurricularYear === undefined
                    ? []
                    : [occurrence.courseUnit.some((unit) => unit.courseUnitYear.eq(activeCurricularYear))]
                return and(...scopePredicate, ...coursePredicate, ...yearPredicate)
              }),
            ),
          )
        }

        return and(...predicates)
      })

      const offset = (filters.page - 1) * filters.pageSize
      const [totalRow, rows] = await Promise.all([
        query.aggregate((aggregate) => ({ total: aggregate.count() })),
        query
          // Newest first. The id breaks ties, so pages stay stable when two
          // requests have the same time.
          .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
          .offset(offset)
          .limit(filters.pageSize)
          .all(),
      ])

      // `canDecide` needs to know whether an option is in scope, which the DB
      // filter (at least one) does not say. The scope is one small row per
      // managed occurrence, so reading it is cheaper than a per-row query.
      const scopedKeys = canDecideAnywhere
        ? null
        : new Set(
            (await db.orm.public.AdminOccurrence.where({ userId: adminUserId }).all()).map(
              (link) => `${link.occurrenceId}:${link.occurrenceYear}`,
            ),
          )
      const inScope = (option: { occurrence: { id: number; year: number } }) =>
        scopedKeys === null || scopedKeys.has(`${option.occurrence.id}:${option.occurrence.year}`)

      const total = totalRow.total
      const page = await hydrate(db, rows)
      return {
        // A request can touch several occurrences. The admin only gets the
        // options inside the scope, and `canDecide` says whether any of them
        // still waits for a decision: each admin decides their own options.
        requests: page.map((request) => ({
          ...request,
          options: request.options.filter(inScope),
          canDecide:
            isDecidableAdminEnrollmentRequest(request) &&
            request.options.some((option) => option.adminState === 'UNTREATED' && inScope(option)),
        })),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },

    async findByIdForAdmin(id) {
      const row = await db.orm.public.EnrollmentRequest.where({ id })
        .select(...REQUEST_COLUMNS)
        .first()
      if (!row) return null
      const [request] = await hydrate(db, [row])
      return request ?? null
    },

    async findScopeForAdmin(adminUserId) {
      const links = await db.orm.public.AdminOccurrence.where({ userId: adminUserId }).all()
      return links.map((link) => ({
        occurrenceId: link.occurrenceId,
        occurrenceYear: link.occurrenceYear,
      }))
    },

    async findClassIds(occurrenceId, occurrenceYear) {
      const classes = await db.orm.public.Class.where((classRow) => classRow.occurrenceId.eq(occurrenceId))
        .where((classRow) => classRow.occurrenceYear.eq(occurrenceYear))
        .select('id')
        .orderBy((classRow) => classRow.id.asc())
        .all()
      return classes.map((classRow) => classRow.id)
    },

    async findEnrolledClassIds(userId, classIds) {
      if (classIds.length === 0) return []
      const enrollments = await db.orm.public.Enrollment.where({ userId })
        .where((enrollment) => enrollment.classId.in(classIds))
        .select('classId')
        .all()
      return enrollments.map((enrollment) => enrollment.classId)
    },

    async applyDecision(write: AdminEnrollmentDecisionWrite): Promise<AdminEnrollmentRequestDecision> {
      return db.transaction(async (tx) => {
        // Lock the request row so two admins deciding different options in
        // parallel each see the other's write when they recompute the request.
        // `forNoKeyUpdate` still allows the option/enrollment writes, which take
        // a key-share lock on this row through their foreign keys.
        const locked = await tx.orm.public.EnrollmentRequest.where({ id: write.requestId }).forNoKeyUpdate().first()
        if (!locked) return { kind: 'not-found' }
        if (!isDecidableAdminEnrollmentRequest(locked)) return { kind: 'not-pending' }

        let applied = 0
        for (const option of write.options) {
          // Conditional on UNTREATED: an option another admin already decided
          // is skipped instead of overwritten.
          const affected = await tx.orm.public.EnrollmentRequestOption.where({
            requestId: write.requestId,
            occurrenceId: option.occurrenceId,
            occurrenceYear: option.occurrenceYear,
          })
            .where((row) => row.adminState.eq('UNTREATED'))
            .updateAndCount({ adminState: option.decision === 'accept' ? 'TREATED' : 'REJECTED' })
          if (affected !== 1) continue
          applied += 1

          if (option.removeClassIds.length > 0) {
            await tx.orm.public.Enrollment.where({ userId: write.userId })
              .where((enrollment) => enrollment.classId.in(option.removeClassIds))
              .deleteAndCount()
          }

          if (option.addClassIds.length > 0) {
            const existing = await tx.orm.public.Enrollment.where({ userId: write.userId })
              .where((enrollment) => enrollment.classId.in(option.addClassIds))
              .select('classId')
              .all()
            const held = new Set(existing.map((enrollment) => enrollment.classId))
            const missing = option.addClassIds.filter((classId) => !held.has(classId))
            if (missing.length > 0) {
              await tx.orm.public.Enrollment.createAll(missing.map((classId) => ({ userId: write.userId, classId })))
            }
          }
        }

        // Another admin decided every option first: nothing left for this call.
        if (applied === 0) return { kind: 'not-pending' }

        // The request is the aggregate of its options, so recompute it from
        // what each admin decided instead of assuming the whole request moved.
        const states = await tx.orm.public.EnrollmentRequestOption.where({ requestId: write.requestId })
          .select('adminState')
          .all()
        if (states.length === 0) return { kind: 'not-pending' }

        // `summariseEnrollmentRequest` is the single source of truth shared with
        // the student cancellation path: status carries the outcome, adminState
        // only says whether every option was handled.
        const state = summariseEnrollmentRequest(states, locked.adminState)

        await tx.orm.public.EnrollmentRequest.where({ id: write.requestId })
          .where((request) => request.status.eq('PENDING'))
          .updateAndCount({ adminState: state.adminState, status: state.status })

        const request = await hydrateOne(tx, write.requestId)
        return { kind: 'ok', request }
      })
    },
  }
}
