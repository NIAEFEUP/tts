import { Temporal } from 'temporal-polyfill'
import { and, or } from '@prisma/orm-postgres/orm-client'

import type {
  AdminEnrollmentDecisionTarget,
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
import { findAdminScopedOccurrenceKeys } from './admin-scope'
import {
  REQUEST_COLUMNS,
  REQUEST_OPTION_COLUMNS,
  loadEnrollmentRequests,
  type RequestRowWithOptions,
} from './prisma-enrollment-request.utils'

type OrmClient = { orm: Db['orm'] }

const occurrenceKey = (occurrenceId: number, occurrenceYear: number) => `${occurrenceId}:${occurrenceYear}`

const inScope = (keys: Set<string> | null, occurrenceId: number, occurrenceYear: number) =>
  keys === null || keys.has(occurrenceKey(occurrenceId, occurrenceYear))

async function adminScopeKeys(client: OrmClient, adminUserId: string): Promise<Set<string> | null> {
  return findAdminScopedOccurrenceKeys(client, adminUserId)
}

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

async function hydrate(client: OrmClient, rows: RequestRowWithOptions[]): Promise<AdminEnrollmentRequest[]> {
  return withUserNames(client, await loadEnrollmentRequests(client, rows))
}

async function hydrateOne(client: OrmClient, id: string): Promise<AdminEnrollmentRequest> {
  const row = await client.orm.public.EnrollmentRequest.where({ id })
    .include('options', (options) => options.select(...REQUEST_OPTION_COLUMNS))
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
              option.occurrence.some((occurrence) =>
                or(
                  occurrence.admins.some((admin) => admin.userId.eq(adminUserId)),
                  occurrence.course.some((course) => course.admins.some((admin) => admin.userId.eq(adminUserId))),
                ),
              ),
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
                  : [
                      or(
                        occurrence.admins.some((admin) => admin.userId.eq(adminUserId)),
                        occurrence.course.some((course) => course.admins.some((admin) => admin.userId.eq(adminUserId))),
                      ),
                    ]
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
          .include('options', (options) => options.select(...REQUEST_OPTION_COLUMNS))
          // Newest first. The id breaks ties, so pages stay stable when two
          // requests have the same time.
          .orderBy([(request) => request.createdAt.desc(), (request) => request.id.desc()])
          .offset(offset)
          .limit(filters.pageSize)
          .all(),
      ])

      // `canDecide` needs to know whether an option is in scope, which the DB
      // filter (at least one) does not say. The scope includes course-derived
      // occurrences, so resolve the same effective scope the query used.
      const scopedKeys = canDecideAnywhere ? null : await adminScopeKeys(db, adminUserId)
      const optionInScope = (option: { occurrence: { id: number; year: number } }) =>
        scopedKeys === null || scopedKeys.has(occurrenceKey(option.occurrence.id, option.occurrence.year))

      const total = totalRow.total
      const page = await hydrate(db, rows)
      return {
        // A request can touch several occurrences. The admin only gets the
        // options inside the scope, and `canDecide` says whether any of them
        // still waits for a decision: each admin decides their own options.
        requests: page.map((request) => ({
          ...request,
          options: request.options.filter(optionInScope),
          canDecide:
            isDecidableAdminEnrollmentRequest(request) &&
            request.options.some((option) => option.adminState === 'UNTREATED' && optionInScope(option)),
        })),
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
      }
    },

    async findByIdForAdmin(id) {
      const row = await db.orm.public.EnrollmentRequest.where({ id })
        .include('options', (options) => options.select(...REQUEST_OPTION_COLUMNS))
        .first()
      if (!row) return null
      const [request] = await hydrate(db, [row])
      return request ?? null
    },

    async findScopeForAdmin(adminUserId) {
      const keys = await findAdminScopedOccurrenceKeys(db, adminUserId)
      const occurrences =
        keys === null
          ? await db.orm.public.Occurrence.select('id', 'year').all()
          : [...keys].map((key) => {
              const [occurrenceId, occurrenceYear] = key.split(':')
              return { id: Number(occurrenceId), year: Number(occurrenceYear) }
            })
      return occurrences
        .map((occurrence) => ({
          occurrenceId: occurrence.id,
          occurrenceYear: occurrence.year,
        }))
        .sort(
          (first, second) => first.occurrenceYear - second.occurrenceYear || first.occurrenceId - second.occurrenceId,
        )
    },

    async resolveDecisionTarget(adminUserId, id): Promise<AdminEnrollmentDecisionTarget> {
      const row = await db.orm.public.EnrollmentRequest.where({ id })
        .include('options', (options) => options.select(...REQUEST_OPTION_COLUMNS))
        .first()
      if (!row) return { kind: 'not-found' }

      const admin = await db.orm.public.User.where({ id: adminUserId }).select('id', 'role').first()
      if (!admin || admin.role === 'USER') return { kind: 'forbidden' }

      const options = row.options
      const scopeKeys = admin.role === 'SUPERUSER' ? null : await adminScopeKeys(db, adminUserId)
      const scopedOptions = options.filter((option) => inScope(scopeKeys, option.occurrenceId, option.occurrenceYear))
      // Scope first, so an admin outside the scope cannot learn the state of the request.
      if (options.length === 0 || scopedOptions.length === 0) return { kind: 'forbidden' }
      if (!isDecidableAdminEnrollmentRequest(row)) return { kind: 'not-pending' }
      if (!scopedOptions.some((option) => option.adminState === 'UNTREATED')) return { kind: 'not-pending' }

      const [request] = await hydrate(db, [row])
      if (!request) throw new Error(`Enrollment request ${id} could not be hydrated`)

      return {
        kind: 'ok',
        userId: row.userId,
        request,
        scope:
          scopeKeys === null
            ? null
            : [...scopeKeys].map((key) => {
                const [occurrenceId, occurrenceYear] = key.split(':')
                return { occurrenceId: Number(occurrenceId), occurrenceYear: Number(occurrenceYear) }
              }),
      }
    },

    async findClassIds(occurrenceId, occurrenceYear) {
      const classes = await db.orm.public.Class.where((classRow) => classRow.occurrenceId.eq(occurrenceId))
        .where((classRow) => classRow.occurrenceYear.eq(occurrenceYear))
        .select('id')
        .orderBy((classRow) => classRow.id.asc())
        .all()
      return classes.map((classRow) => classRow.id)
    },

    async applyDecision(write: AdminEnrollmentDecisionWrite): Promise<AdminEnrollmentRequestDecision> {
      return db.transaction(async (tx) => {
        // Read the owner before locking, so the admin and the student can be
        // locked together in ascending id order. Role changes, scope changes
        // and enrollment decisions all take user locks in this same order, so
        // they serialize without deadlocking and a decision cannot commit after
        // losing its authority.
        const initial = await tx.orm.public.EnrollmentRequest.where({ id: write.requestId })
          .select('id', 'userId')
          .first()
        if (!initial) return { kind: 'not-found' }
        const userId = initial.userId

        const lockedUsers = await tx.orm.public.User.where((user) => user.id.in([write.adminUserId, userId]))
          .orderBy((user) => user.id.asc())
          .forNoKeyUpdate()
          .select('id', 'role', 'enrollmentsSyncedAt')
          .all()
        const admin = lockedUsers.find((user) => user.id === write.adminUserId)
        if (!admin || admin.role === 'USER') return { kind: 'forbidden' }
        const student = lockedUsers.find((user) => user.id === userId)
        if (!student) throw new Error(`User ${userId} not found`)

        // Lock the request so two admins deciding different options in parallel
        // each see the other's write when they recompute the request.
        // `forNoKeyUpdate` still allows the option/enrollment writes, which take
        // a key-share lock on this row through their foreign keys.
        const row = await tx.orm.public.EnrollmentRequest.where({ id: write.requestId })
          .forNoKeyUpdate()
          .select(...REQUEST_COLUMNS)
          .first()
        if (!row) return { kind: 'not-found' }

        const options = await tx.orm.public.EnrollmentRequestOption.where({ requestId: write.requestId }).all()
        const scopeKeys = admin.role === 'SUPERUSER' ? null : await adminScopeKeys(tx, write.adminUserId)
        const scopedOptions = options.filter((option) => inScope(scopeKeys, option.occurrenceId, option.occurrenceYear))
        // Scope first, so an admin outside the scope cannot learn the state of the request.
        if (options.length === 0 || scopedOptions.length === 0) return { kind: 'forbidden' }
        if (!write.options.every((option) => inScope(scopeKeys, option.occurrenceId, option.occurrenceYear))) {
          return { kind: 'forbidden' }
        }
        if (!isDecidableAdminEnrollmentRequest(row)) return { kind: 'not-pending' }

        // Capture whether the student's schedule was already initialized before
        // an accepted drop can delete their last enrollment row. A student with
        // rows but no marker is still initialized (getSyncState treats
        // rows as loaded). Only stamp when an acceptance changes an initialized
        // schedule; stamping a never-loaded student would make their first
        // schedule page skip Sigarra and show only this change.
        const existingEnrollment =
          student.enrollmentsSyncedAt === null
            ? await tx.orm.public.Enrollment.where({ userId }).select('classId').first()
            : null
        const wasInitialized = student.enrollmentsSyncedAt !== null || existingEnrollment !== null

        let applied = 0
        let appliedAccept = false
        for (const option of write.options) {
          // Conditional on UNTREATED: an option another admin already decided
          // is skipped instead of overwritten.
          const affected = await tx.orm.public.EnrollmentRequestOption.where({
            requestId: write.requestId,
            occurrenceId: option.occurrenceId,
            occurrenceYear: option.occurrenceYear,
          })
            .where((optionRow) => optionRow.adminState.eq('UNTREATED'))
            .updateAndCount({
              adminState: option.decision === 'accept' ? 'TREATED' : 'REJECTED',
              decidedAt: Temporal.Now.instant(),
            })
          if (affected !== 1) continue
          applied += 1
          if (option.decision === 'accept') appliedAccept = true

          let changed = false
          if (option.dropOccurrence) {
            // Resolve the dropped occurrence's classes after the student lock:
            // a catalog sync may have added a class and a schedule refresh may
            // have enrolled the student in it after the use-case planned.
            const occurrenceClasses = await tx.orm.public.Class.where((classRow) =>
              classRow.occurrenceId.eq(option.occurrenceId),
            )
              .where((classRow) => classRow.occurrenceYear.eq(option.occurrenceYear))
              .select('id')
              .all()
            if (occurrenceClasses.length > 0) {
              const dropped = await tx.orm.public.Enrollment.where({ userId })
                .where((enrollment) => enrollment.classId.in(occurrenceClasses.map((classRow) => classRow.id)))
                .deleteAndCount()
              changed = dropped > 0
            }
          }

          if (option.addClassIds.length > 0) {
            // Check the whole occurrence, not only the target class: a
            // concurrent schedule sync may have added another class of this
            // occurrence while the use-case was planning, and one class per
            // occurrence is enough.
            const occurrenceClasses = await tx.orm.public.Class.where((classRow) =>
              classRow.occurrenceId.eq(option.occurrenceId),
            )
              .where((classRow) => classRow.occurrenceYear.eq(option.occurrenceYear))
              .select('id')
              .all()
            const occurrenceClassIds = occurrenceClasses.map((classRow) => classRow.id)
            const checkIds = occurrenceClassIds.length > 0 ? occurrenceClassIds : option.addClassIds
            const existing = await tx.orm.public.Enrollment.where({ userId })
              .where((enrollment) => enrollment.classId.in(checkIds))
              .select('classId')
              .all()
            if (existing.length === 0) {
              await tx.orm.public.Enrollment.createAll(option.addClassIds.map((classId) => ({ userId, classId })))
              changed = true
            }
          }

          // The schedule already matched the option, so there is no local
          // change for an automatic refresh to keep.
          if (option.decision === 'accept' && !changed) {
            await tx.orm.public.EnrollmentRequestOption.where({
              requestId: write.requestId,
              occurrenceId: option.occurrenceId,
              occurrenceYear: option.occurrenceYear,
            }).update({ seenInSigarraAt: Temporal.Now.instant() })
          }
        }

        // Another admin decided every option first: nothing left for this call.
        if (applied === 0) return { kind: 'not-pending' }

        // The accepted decision owns the student's local enrollment state now,
        // even when it leaves zero rows (a drop). Only stamp when the schedule
        // was already initialized (the use-case syncs a brand-new student first).
        if (appliedAccept && wasInitialized) {
          await tx.orm.public.User.where({ id: userId }).update({ enrollmentsSyncedAt: Temporal.Now.instant() })
        }

        // The request is the aggregate of its options, so recompute it from
        // what each admin decided instead of assuming the whole request moved.
        const states = await tx.orm.public.EnrollmentRequestOption.where({ requestId: write.requestId })
          .select('adminState')
          .all()
        if (states.length === 0) return { kind: 'not-pending' }

        // `summariseEnrollmentRequest` is the single source of truth shared with
        // the student cancellation path: status carries the outcome, adminState
        // only says whether every option was handled.
        const state = summariseEnrollmentRequest(states, row.adminState)

        await tx.orm.public.EnrollmentRequest.where({ id: write.requestId })
          .where((request) => request.status.eq('PENDING'))
          .updateAndCount({ adminState: state.adminState, status: state.status })

        const hydrated = await hydrateOne(tx, write.requestId)
        // The decision response follows the same scope rule as the list: an
        // admin only sees the options of occurrences they manage. A SUPERUSER
        // (`scopeKeys === null`) gets every option.
        const request =
          scopeKeys === null
            ? hydrated
            : {
                ...hydrated,
                options: hydrated.options.filter((option) =>
                  inScope(scopeKeys, option.occurrence.id, option.occurrence.year),
                ),
              }
        return { kind: 'ok', request }
      })
    },
  }
}
