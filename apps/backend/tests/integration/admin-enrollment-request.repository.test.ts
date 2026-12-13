import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import {
  createAcceptAdminEnrollmentRequest,
  createRejectAdminEnrollmentRequest,
} from '@/application/use-cases/admin-enrollment-requests/decide-admin-enrollment-request'
import { createCancelEnrollmentRequestOption } from '@/application/use-cases/enrollment-requests/cancel-enrollment-request-option'
import { createWithdrawEnrollmentRequest } from '@/application/use-cases/enrollment-requests/withdraw-enrollment-request'
import type {
  EnrollmentRequestAdminState,
  EnrollmentRequestOptionAdminState,
  EnrollmentRequestStatus,
} from '@/domain/ports/enrollment-request.repository'
import { createPrismaAdminEnrollmentRequestRepository } from '@/infrastructure/database/repositories/prisma-admin-enrollment-request.repository'
import { createEnrollmentRequestRepository } from '@/infrastructure/database/repositories/prisma-enrollment-request.repository'
import { db } from '@/infrastructure/database/prisma'

// Needs a seeded PostgreSQL database (`bun run db:seed:demo`). Opt-in so the
// default `bun run test` stays database-free: `bun run test:db`.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1'
const describeDb = RUN_DB_TESTS ? describe : describe.skip

const ADMIN_ID = '900000101'
const OTHER_ADMIN_ID = '900000103'
const STUDENT_ID = '900000102'
const ADMIN_EMAIL = 'db-admin-request@up.pt'
const OTHER_ADMIN_EMAIL = 'db-admin-request-other@up.pt'
const STUDENT_EMAIL = 'db-admin-request-student@up.pt'

type OccurrenceKey = { id: number; year: number }

describeDb('admin enrollment request repository against the database', () => {
  const adminRequests = createPrismaAdminEnrollmentRequestRepository({ db })
  const studentRequests = createEnrollmentRequestRepository({ db })
  const acceptEnrollmentRequest = createAcceptAdminEnrollmentRequest({ adminEnrollmentRequests: adminRequests })
  const rejectEnrollmentRequest = createRejectAdminEnrollmentRequest({ adminEnrollmentRequests: adminRequests })
  const cancelEnrollmentRequestOption = createCancelEnrollmentRequestOption({ enrollmentRequests: studentRequests })
  const withdrawEnrollmentRequest = createWithdrawEnrollmentRequest({ enrollmentRequests: studentRequests })

  let inScope: OccurrenceKey
  let outOfScope: OccurrenceKey
  let inScopeClassIds: number[] = []
  let outOfScopeClassIds: number[] = []

  async function removeTestData() {
    await db.orm.public.EnrollmentRequest.where({ userId: STUDENT_ID }).deleteAll()
    await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).deleteAll()
    await db.orm.public.AdminOccurrence.where((admin) => admin.userId.in([ADMIN_ID, OTHER_ADMIN_ID])).deleteAll()
    await db.orm.public.User.where((user) => user.id.in([ADMIN_ID, OTHER_ADMIN_ID, STUDENT_ID])).deleteAll()
  }

  async function createRequest({
    options,
    status = 'PENDING',
    adminState = 'UNTREATED',
    createdAt = Temporal.Now.instant(),
  }: {
    options: Array<OccurrenceKey & { adminState?: EnrollmentRequestOptionAdminState; enrolling?: boolean }>
    status?: EnrollmentRequestStatus
    adminState?: EnrollmentRequestAdminState
    createdAt?: Temporal.Instant
  }) {
    const request = await db.orm.public.EnrollmentRequest.create({
      userId: STUDENT_ID,
      status,
      adminState,
      createdAt,
    })
    await db.orm.public.EnrollmentRequestOption.createAll(
      options.map((option) => ({
        requestId: request.id,
        occurrenceId: option.id,
        occurrenceYear: option.year,
        enrolling: option.enrolling ?? true,
        adminState: option.adminState ?? 'UNTREATED',
      })),
    )
    return request.id
  }

  beforeAll(async () => {
    const classes = await db.orm.public.Class.select('id', 'occurrenceId', 'occurrenceYear')
      .orderBy((classRow) => classRow.id.asc())
      .all()

    const groups = new Map<string, { occurrence: OccurrenceKey; classes: number[] }>()
    for (const classRow of classes) {
      const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
      const group = groups.get(key) ?? {
        occurrence: { id: classRow.occurrenceId, year: classRow.occurrenceYear },
        classes: [],
      }
      group.classes.push(classRow.id)
      groups.set(key, group)
    }

    const [first, second] = [...groups.values()].filter((group) => group.classes.length > 0)
    if (!first || !second) throw new Error('Run `bun run db:seed:demo` before the database tests')

    inScope = first.occurrence
    outOfScope = second.occurrence
    inScopeClassIds = first.classes.sort((a, b) => a - b)
    outOfScopeClassIds = second.classes.sort((a, b) => a - b)

    await removeTestData()
    await db.orm.public.User.createAll([
      { id: ADMIN_ID, name: 'DB Admin Request', email: ADMIN_EMAIL },
      { id: OTHER_ADMIN_ID, name: 'DB Other Admin Request', email: OTHER_ADMIN_EMAIL },
      { id: STUDENT_ID, name: 'DB Student Request', email: STUDENT_EMAIL },
    ])
    await db.orm.public.AdminOccurrence.create({
      userId: ADMIN_ID,
      occurrenceId: inScope.id,
      occurrenceYear: inScope.year,
    })
    await db.orm.public.AdminOccurrence.create({
      userId: OTHER_ADMIN_ID,
      occurrenceId: outOfScope.id,
      occurrenceYear: outOfScope.year,
    })
  })

  beforeEach(async () => {
    await db.orm.public.EnrollmentRequest.where({ userId: STUDENT_ID }).deleteAll()
    await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).deleteAll()
  })

  afterAll(removeTestData)

  it('filters by scope in the database and lets an admin decide their own options', async () => {
    const inScopeId = await createRequest({ options: [inScope] })
    const outOfScopeId = await createRequest({ options: [outOfScope] })
    const mixedId = await createRequest({ options: [inScope, outOfScope] })

    const page = await adminRequests.findForAdmin(ADMIN_ID, { page: 1, pageSize: 20 })

    expect(page.total).toBe(2)
    expect(page.requests.map((request) => request.id).sort()).toEqual([inScopeId, mixedId].sort())
    expect(page.requests.some((request) => request.id === outOfScopeId)).toBe(false)

    const mixed = page.requests.find((request) => request.id === mixedId)
    // The admin sees only their own option, but that option still waits for a
    // decision, so the request is actionable for them.
    expect(mixed?.options.map((option) => option.occurrence.id)).toEqual([inScope.id])
    expect(mixed?.canDecide).toBe(true)

    const single = page.requests.find((request) => request.id === inScopeId)
    expect(single?.canDecide).toBe(true)
  })

  it('lists every request for a SUPERUSER, including occurrences outside any scope', async () => {
    const outOfScopeId = await createRequest({ options: [outOfScope] })

    const page = await adminRequests.findForAdmin(ADMIN_ID, { page: 1, pageSize: 20 }, true)

    expect(page.requests.map((request) => request.id)).toContain(outOfScopeId)
    const listed = page.requests.find((request) => request.id === outOfScopeId)
    expect(listed?.canDecide).toBe(true)
    expect(listed?.options.map((option) => option.occurrence.id)).toEqual([outOfScope.id])
  })

  it('filters by state, course and curricular year, and paginates in the database', async () => {
    const occurrence = await db.orm.public.Occurrence.where({ id: inScope.id, year: inScope.year })
      .select('courseId', 'courseUnitId')
      .first()
    if (!occurrence) throw new Error('Occurrence fixture disappeared')
    const unit = await db.orm.public.CourseUnit.where({ id: occurrence.courseUnitId }).select('courseUnitYear').first()
    if (!unit) throw new Error('Course unit fixture disappeared')

    await createRequest({ options: [inScope], adminState: 'UNTREATED' })
    await createRequest({ options: [inScope], adminState: 'AWAITING_INFORMATION' })
    await createRequest({ options: [inScope], adminState: 'REJECTED' })

    const filtered = await adminRequests.findForAdmin(ADMIN_ID, {
      page: 1,
      pageSize: 20,
      activeStates: ['UNTREATED', 'AWAITING_INFORMATION'],
      activeCourse: occurrence.courseId,
      activeCurricularYear: unit.courseUnitYear,
    })
    expect(filtered.total).toBe(2)

    const otherCourse = await adminRequests.findForAdmin(ADMIN_ID, {
      page: 1,
      pageSize: 20,
      activeCourse: occurrence.courseId + 1,
    })
    expect(otherCourse.total).toBe(0)

    const firstPage = await adminRequests.findForAdmin(ADMIN_ID, { page: 1, pageSize: 2 })
    expect(firstPage).toMatchObject({ page: 1, pageSize: 2, total: 3, totalPages: 2 })
    expect(firstPage.requests).toHaveLength(2)

    const secondPage = await adminRequests.findForAdmin(ADMIN_ID, { page: 2, pageSize: 2 })
    expect(secondPage.requests).toHaveLength(1)
    expect(secondPage.total).toBe(3)
  })

  it('returns the admin scope and a full request with the student name', async () => {
    const id = await createRequest({ options: [inScope] })

    expect(await adminRequests.findScopeForAdmin(ADMIN_ID)).toEqual([
      { occurrenceId: inScope.id, occurrenceYear: inScope.year },
    ])
    expect(await adminRequests.findByIdForAdmin(id)).toMatchObject({
      id,
      userId: STUDENT_ID,
      userName: 'DB Student Request',
      options: [{ occurrence: { id: inScope.id, year: inScope.year }, adminState: 'UNTREATED' }],
    })
  })

  it('accepts through the use-case: state and enrollment writes are applied once', async () => {
    const id = await createRequest({ options: [inScope] })

    // The lowest class id is chosen, and the request becomes ACCEPTED/TREATED.
    const accepted = await acceptEnrollmentRequest(ADMIN_ID, id)
    expect(accepted.kind).toBe('ok')
    if (accepted.kind !== 'ok') return
    expect(accepted.request).toMatchObject({ id, status: 'ACCEPTED', adminState: 'TREATED' })
    expect(accepted.request.options).toMatchObject([{ adminState: 'TREATED' }])

    const enrollments = await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).select('classId').all()
    expect(enrollments).toEqual([{ classId: inScopeClassIds[0] }])

    // A second decision is refused and does not write anything else.
    const again = await acceptEnrollmentRequest(ADMIN_ID, id)
    expect(again).toEqual({ kind: 'not-pending' })
    expect(await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).select('classId').all()).toEqual([
      { classId: inScopeClassIds[0] },
    ])
  })

  it('decides only the options in my scope and leaves the rest to the other admin', async () => {
    const id = await createRequest({ options: [inScope, outOfScope] })

    // The first admin accepts their occurrence; the other option still waits.
    const partial = await acceptEnrollmentRequest(ADMIN_ID, id)
    expect(partial).toMatchObject({
      kind: 'ok',
      request: { id, status: 'PENDING', adminState: 'PARTIALLY_TREATED' },
    })
    if (partial.kind !== 'ok') return
    expect(partial.request.options).toMatchObject([
      { occurrence: { id: inScope.id }, adminState: 'TREATED' },
      { occurrence: { id: outOfScope.id }, adminState: 'UNTREATED' },
    ])
    expect(await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).select('classId').all()).toEqual([
      { classId: inScopeClassIds[0] },
    ])

    // The second admin finishes their own occurrence: the request is accepted.
    const completed = await acceptEnrollmentRequest(OTHER_ADMIN_ID, id)
    expect(completed).toMatchObject({
      kind: 'ok',
      request: { id, status: 'ACCEPTED', adminState: 'TREATED' },
    })
    expect(await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).select('classId').all()).toEqual([
      { classId: inScopeClassIds[0] },
      { classId: outOfScopeClassIds[0] },
    ])
  })

  it('lets a SUPERUSER decide options outside any scope', async () => {
    const id = await createRequest({ options: [outOfScope] })

    const accepted = await acceptEnrollmentRequest(ADMIN_ID, id, true)
    expect(accepted).toMatchObject({ kind: 'ok', request: { status: 'ACCEPTED', adminState: 'TREATED' } })
    expect(await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).select('classId').all()).toEqual([
      { classId: outOfScopeClassIds[0] },
    ])
  })

  it('rejects my options, closing the request and leaving enrollments untouched', async () => {
    const id = await createRequest({ options: [inScope] })

    const rejected = await rejectEnrollmentRequest(ADMIN_ID, id)
    expect(rejected).toMatchObject({
      kind: 'ok',
      // Every option was handled, so adminState is TREATED; the outcome is in
      // `status`, not in the admin state.
      request: { id, status: 'REJECTED', adminState: 'TREATED' },
    })
    if (rejected.kind !== 'ok') return
    expect(rejected.request.options).toMatchObject([{ adminState: 'REJECTED' }])
    expect(await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).all()).toEqual([])

    expect(await acceptEnrollmentRequest(ADMIN_ID, id)).toEqual({ kind: 'not-pending' })
    expect(await rejectEnrollmentRequest(ADMIN_ID, id)).toEqual({ kind: 'not-pending' })
  })

  it('cancels a waiting option and closes the request when the last one goes', async () => {
    const id = await createRequest({ options: [inScope, outOfScope] })

    const first = await cancelEnrollmentRequestOption(STUDENT_ID, id, inScope.id, inScope.year)
    expect(first).toMatchObject({ kind: 'ok', request: { id, status: 'PENDING', adminState: 'UNTREATED' } })
    if (first.kind !== 'ok') return
    expect(first.request.options).toMatchObject([
      { occurrence: { id: inScope.id }, adminState: 'CANCELLED' },
      { occurrence: { id: outOfScope.id }, adminState: 'UNTREATED' },
    ])

    const second = await cancelEnrollmentRequestOption(STUDENT_ID, id, outOfScope.id, outOfScope.year)
    expect(second).toMatchObject({ kind: 'ok', request: { id, status: 'CANCELLED' } })

    // Nothing waits for a decision anymore, so the admins cannot act on it.
    expect(await acceptEnrollmentRequest(ADMIN_ID, id)).toEqual({ kind: 'not-pending' })
  })

  it('refuses to cancel a decided option and to withdraw a partially decided request', async () => {
    const id = await createRequest({ options: [inScope, outOfScope] })
    expect(await acceptEnrollmentRequest(ADMIN_ID, id)).toMatchObject({ kind: 'ok' })

    // The accepted occurrence is final for the student.
    expect(await cancelEnrollmentRequestOption(STUDENT_ID, id, inScope.id, inScope.year)).toEqual({
      kind: 'option-already-decided',
    })
    // And the whole request cannot be called "cancelled" anymore.
    expect(await withdrawEnrollmentRequest(STUDENT_ID, id)).toEqual({ kind: 'partially-decided' })

    // The option that still waits can be cancelled on its own.
    expect(await cancelEnrollmentRequestOption(STUDENT_ID, id, outOfScope.id, outOfScope.year)).toMatchObject({
      kind: 'ok',
      request: { status: 'ACCEPTED', adminState: 'TREATED' },
    })
  })

  it('lets the two admins end the same request as PARTIALLY_ACCEPTED', async () => {
    const id = await createRequest({ options: [inScope, outOfScope] })

    expect(await acceptEnrollmentRequest(ADMIN_ID, id)).toMatchObject({
      kind: 'ok',
      request: { id, status: 'PENDING', adminState: 'PARTIALLY_TREATED' },
    })
    expect(await rejectEnrollmentRequest(OTHER_ADMIN_ID, id)).toMatchObject({
      kind: 'ok',
      request: { id, status: 'PARTIALLY_ACCEPTED', adminState: 'TREATED' },
    })
  })

  it('frees a decided occurrence for a new request', async () => {
    const id = await createRequest({ options: [inScope] })
    expect(await acceptEnrollmentRequest(ADMIN_ID, id)).toMatchObject({ kind: 'ok' })

    // The decided option no longer blocks a new intent for the occurrence, so
    // the student can ask to drop the course unit they were accepted into.
    const outcome = await studentRequests.create({
      userId: STUDENT_ID,
      options: [{ occurrenceId: inScope.id, occurrenceYear: inScope.year, enrolling: false }],
    })
    expect(outcome.kind).toBe('created')
  })

  it('removes every class of a dropped occurrence on accept', async () => {
    const id = await createRequest({ options: [{ ...inScope, enrolling: false }] })
    await db.orm.public.Enrollment.createAll(inScopeClassIds.map((classId) => ({ userId: STUDENT_ID, classId })))

    const accepted = await acceptEnrollmentRequest(ADMIN_ID, id)

    expect(accepted).toMatchObject({ kind: 'ok', request: { id, status: 'ACCEPTED', adminState: 'TREATED' } })
    expect(await db.orm.public.Enrollment.where({ userId: STUDENT_ID }).all()).toEqual([])
  })
})
