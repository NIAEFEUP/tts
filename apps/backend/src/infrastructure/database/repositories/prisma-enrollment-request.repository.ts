import {
  DECIDABLE_ADMIN_STATES,
  isDecidableAdminEnrollmentRequest,
} from '@/domain/ports/admin-enrollment-request.repository'
import type {
  CancelEnrollmentRequestOptionOutcome,
  CreateEnrollmentRequestOutcome,
  EnrollmentRequest,
  EnrollmentRequestRepository,
  NewEnrollmentRequestOption,
  WithdrawEnrollmentRequestOutcome,
} from '@/domain/ports/enrollment-request.repository'
import { summariseEnrollmentRequest } from '@/domain/services/enrollment-request-state'
import type { Db } from '@/infrastructure/database/prisma'
import { REQUEST_OPTION_COLUMNS, loadEnrollmentRequests } from './prisma-enrollment-request.utils'

/** The slice of the client the reads need, shared by `db` and a transaction. */
type OrmClient = { orm: Db['orm'] }

/**
 * The first incoming option that already exists on one of the student's
 * pending, still-decidable requests. Withdrawn and final requests no longer
 * hold a live intent (even if an older writer left their options `UNTREATED`),
 * so they neither block resubmission nor let a decision be undone. `enrolling`
 * is ignored: one live intent per occurrence is enough.
 */
async function findActiveDuplicate(
  client: OrmClient,
  userId: string,
  options: NewEnrollmentRequestOption[],
): Promise<{ occurrenceId: number; occurrenceYear: number } | null> {
  const activeRequests = await client.orm.public.EnrollmentRequest.where((request) => request.userId.eq(userId))
    .where((request) => request.status.eq('PENDING'))
    .where((request) => request.adminState.in([...DECIDABLE_ADMIN_STATES]))
    .select('id')
    .all()

  if (activeRequests.length === 0) return null

  const activeOptions = await client.orm.public.EnrollmentRequestOption.where((option) =>
    option.requestId.in(activeRequests.map((request) => request.id)),
  )
    .where((option) => option.adminState.eq('UNTREATED'))
    .select('occurrenceId', 'occurrenceYear')
    .all()

  const activeKeys = new Set(activeOptions.map((option) => `${option.occurrenceId}:${option.occurrenceYear}`))

  for (const option of options) {
    if (activeKeys.has(`${option.occurrenceId}:${option.occurrenceYear}`)) {
      return { occurrenceId: option.occurrenceId, occurrenceYear: option.occurrenceYear }
    }
  }

  return null
}

export function createEnrollmentRequestRepository({ db }: { db: Db }): EnrollmentRequestRepository {
  async function findById(id: string): Promise<EnrollmentRequest | null> {
    const row = await db.orm.public.EnrollmentRequest.where({ id })
      .include('options', (options) => options.select(...REQUEST_OPTION_COLUMNS))
      .first()

    if (!row) return null

    const [request] = await loadEnrollmentRequests(db, [row])
    return request ?? null
  }

  return {
    async findByUserId(userId) {
      const rows = await db.orm.public.EnrollmentRequest.where({ userId })
        .include('options', (options) => options.select(...REQUEST_OPTION_COLUMNS))
        .orderBy((request) => request.createdAt.desc())
        .all()

      return loadEnrollmentRequests(db, rows)
    },

    findById,

    async create({ userId, options }) {
      return db.transaction(async (tx): Promise<CreateEnrollmentRequestOutcome> => {
        // Serialize submissions for the same student. `forNoKeyUpdate` blocks
        // a second transaction here while still allowing the `FOR KEY SHARE`
        // taken by EnrollmentRequest's foreign-key check on this user row.
        const user = await tx.orm.public.User.where({ id: userId }).forNoKeyUpdate().select('id').first()
        if (!user) throw new Error(`User ${userId} not found`)

        // Authoritative duplicate check: it runs after the lock and in the
        // same transaction as the insert, so two concurrent requests cannot
        // both create an active option for the same occurrence.
        const duplicate = await findActiveDuplicate(tx, userId, options)
        if (duplicate) return { kind: 'duplicate', ...duplicate }

        const request = await tx.orm.public.EnrollmentRequest.select('id').create({ userId })

        await tx.orm.public.EnrollmentRequestOption.createAll(
          options.map((option) => ({
            requestId: request.id,
            occurrenceId: option.occurrenceId,
            occurrenceYear: option.occurrenceYear,
            enrolling: option.enrolling,
          })),
        )

        // Hydrate before committing: if this read fails, the request and its
        // options roll back together and the student can retry safely.
        const row = await tx.orm.public.EnrollmentRequest.where({ id: request.id })
          .include('options', (options) => options.select(...REQUEST_OPTION_COLUMNS))
          .first()
        if (!row) throw new Error(`Enrollment request ${request.id} not found after creation`)

        const [created] = await loadEnrollmentRequests(tx, [row])
        if (!created) throw new Error(`Enrollment request ${request.id} could not be hydrated`)

        return { kind: 'created', request: created }
      })
    },

    async withdraw(id) {
      return db.transaction(async (tx): Promise<WithdrawEnrollmentRequestOutcome> => {
        // Lock the request row so a decision from an admin cannot slip between
        // the check and the write. `forNoKeyUpdate` still allows the option and
        // enrollment writes, which take a key-share lock through the FK.
        const locked = await tx.orm.public.EnrollmentRequest.where({ id })
          .forNoKeyUpdate()
          .select('id', 'status', 'adminState')
          .first()
        if (!locked || !isDecidableAdminEnrollmentRequest(locked)) return 'not-pending'

        const options = await tx.orm.public.EnrollmentRequestOption.where({ requestId: id }).select('adminState').all()

        // A decision is final: the student cannot withdraw an option an admin
        // already accepted or rejected, so the whole request is not "cancelled".
        // Options the student cancelled beforehand are not admin decisions.
        if (options.some((option) => option.adminState === 'TREATED' || option.adminState === 'REJECTED')) {
          return 'partially-decided'
        }

        await tx.orm.public.EnrollmentRequestOption.where({ requestId: id }).updateAndCount({
          adminState: 'CANCELLED',
        })
        await tx.orm.public.EnrollmentRequest.where({ id }).updateAndCount({ status: 'CANCELLED' })

        return 'withdrawn'
      })
    },

    async cancelOption(id, option) {
      return db.transaction(async (tx): Promise<CancelEnrollmentRequestOptionOutcome> => {
        const locked = await tx.orm.public.EnrollmentRequest.where({ id })
          .forNoKeyUpdate()
          .select('id', 'status', 'adminState')
          .first()
        if (!locked) return { kind: 'not-found' }
        if (!isDecidableAdminEnrollmentRequest(locked)) return { kind: 'not-pending' }

        // Conditional on UNTREATED, like the admin decision: a concurrent
        // cancel or decision cannot be overwritten.
        const affected = await tx.orm.public.EnrollmentRequestOption.where({
          requestId: id,
          occurrenceId: option.occurrenceId,
          occurrenceYear: option.occurrenceYear,
        })
          .where((row) => row.adminState.eq('UNTREATED'))
          .updateAndCount({ adminState: 'CANCELLED' })

        if (affected !== 1) {
          const exists = await tx.orm.public.EnrollmentRequestOption.where({
            requestId: id,
            occurrenceId: option.occurrenceId,
            occurrenceYear: option.occurrenceYear,
          })
            .select('requestId')
            .first()
          return exists ? { kind: 'already-decided' } : { kind: 'not-found' }
        }

        // The request is the aggregate of its options, so recompute it from
        // what is left instead of assuming the withdrawal closed it.
        const states = await tx.orm.public.EnrollmentRequestOption.where({ requestId: id }).select('adminState').all()
        const state = summariseEnrollmentRequest(states, locked.adminState)
        await tx.orm.public.EnrollmentRequest.where({ id }).updateAndCount({
          status: state.status,
          adminState: state.adminState,
        })

        const row = await tx.orm.public.EnrollmentRequest.where({ id })
          .include('options', (options) => options.select(...REQUEST_OPTION_COLUMNS))
          .first()
        if (!row) throw new Error(`Enrollment request ${id} not found after cancelling an option`)

        const [request] = await loadEnrollmentRequests(tx, [row])
        if (!request) throw new Error(`Enrollment request ${id} could not be hydrated`)

        return { kind: 'cancelled', request }
      })
    },
  }
}
