import { t, type TSchema } from 'elysia'

import { ADMIN_ENROLLMENT_REQUEST_STATES } from '@/domain/ports/admin-enrollment-request.repository'
import type {
  EnrollmentRequestAdminState,
  EnrollmentRequestOptionAdminState,
  EnrollmentRequestStatus,
} from '@/domain/ports/enrollment-request.repository'

// Wire schemas for `/v1/enrollment-requests`. Status and admin-state unions are
// declared with `satisfies Record<..., TSchema>` so a value added to the domain
// without a matching wire schema becomes a compile error.

const STATUS = {
  PENDING: t.Literal('PENDING'),
  ACCEPTED: t.Literal('ACCEPTED'),
  REJECTED: t.Literal('REJECTED'),
  PARTIALLY_ACCEPTED: t.Literal('PARTIALLY_ACCEPTED'),
  CANCELLED: t.Literal('CANCELLED'),
} satisfies Record<EnrollmentRequestStatus, TSchema>

export const enrollmentRequestStatusSchema = t.Union([
  STATUS.PENDING,
  STATUS.ACCEPTED,
  STATUS.REJECTED,
  STATUS.PARTIALLY_ACCEPTED,
  STATUS.CANCELLED,
])

// Built from the single domain list, so adding a state there updates the wire
// schema too instead of leaving a hand-maintained union behind. The explicit
// tuple type keeps TypeBox's `Union` inference on the literal union rather than
// widening to `never`.
type AdminStateLiteral = ReturnType<typeof t.Literal<EnrollmentRequestAdminState>>

const adminStateLiterals = ADMIN_ENROLLMENT_REQUEST_STATES.map((state) => t.Literal(state) as AdminStateLiteral)

export const enrollmentRequestAdminStateSchema = t.Union(
  adminStateLiterals as [AdminStateLiteral, ...AdminStateLiteral[]],
)

// Per-option decision, exposed to the student too: it is how the student knows
// which occurrence was accepted, rejected or still waits.
const OPTION_STATE = {
  UNTREATED: t.Literal('UNTREATED'),
  TREATED: t.Literal('TREATED'),
  REJECTED: t.Literal('REJECTED'),
  CANCELLED: t.Literal('CANCELLED'),
} satisfies Record<EnrollmentRequestOptionAdminState, TSchema>

export const enrollmentRequestOptionAdminStateSchema = t.Union([
  OPTION_STATE.UNTREATED,
  OPTION_STATE.TREATED,
  OPTION_STATE.REJECTED,
  OPTION_STATE.CANCELLED,
])

/** One option, with the occurrence, course-unit data and its decision. */
export const enrollmentRequestOptionSchema = t.Object({
  occurrence: t.Object({
    id: t.Integer(),
    year: t.Integer(),
    semester: t.Union([t.Literal(1), t.Literal(2)]),
    courseUnit: t.Object({
      id: t.Integer(),
      acronym: t.String(),
      name: t.String(),
    }),
  }),
  enrolling: t.Boolean(),
  adminState: enrollmentRequestOptionAdminStateSchema,
})

/** Admin view of an option: same shape; the admin endpoints just add the student. */
export const adminEnrollmentRequestOptionSchema = enrollmentRequestOptionSchema

/** A request as list, create and detail responses expose it. */
export const enrollmentRequestSchema = t.Object({
  id: t.String(),
  status: enrollmentRequestStatusSchema,
  adminState: enrollmentRequestAdminStateSchema,
  // ISO strings, not t.Date(): JSON carries strings and t.Date() would make
  // Eden type them as Date objects.
  createdAt: t.String({ format: 'date-time' }),
  updatedAt: t.String({ format: 'date-time' }),
  options: t.Array(enrollmentRequestOptionSchema),
})

/**
 * A request as the admin endpoints expose it: the student request plus who made
 * it. `userId` is the student number.
 */
export const adminEnrollmentRequestSchema = t.Object({
  ...enrollmentRequestSchema.properties,
  userId: t.String(),
  userName: t.String(),
  options: t.Array(adminEnrollmentRequestOptionSchema),
})

/** A list row also says whether this admin can decide it now. */
export const adminEnrollmentRequestListItemSchema = t.Object({
  ...adminEnrollmentRequestSchema.properties,
  canDecide: t.Boolean(),
})

/** Body of `POST /v1/enrollment-requests`. Between 1 and 20 options. */
export const createEnrollmentRequestSchema = t.Object({
  options: t.Array(
    t.Object({
      // Occurrence.id is a PostgreSQL `integer`; larger values would fail in
      // the database instead of the schema.
      occurrenceId: t.Integer({ maximum: 2147483647 }),
      occurrenceYear: t.Integer(),
      enrolling: t.Boolean(),
    }),
    { minItems: 1, maxItems: 20 },
  ),
})
