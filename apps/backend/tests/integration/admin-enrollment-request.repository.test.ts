import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import {
  createAcceptAdminEnrollmentRequest,
  createRejectAdminEnrollmentRequest,
} from '@/application/use-cases/admin-enrollment-requests/decide-admin-enrollment-request'
import { createCancelEnrollmentRequestOption } from '@/application/use-cases/enrollment-requests/cancel-enrollment-request-option'
import { createWithdrawEnrollmentRequest } from '@/application/use-cases/enrollment-requests/withdraw-enrollment-request'
import { createEnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type { EnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import { createGetSchedule } from '@/application/use-cases/schedule/get-schedule'
import type { AdminEnrollmentDecisionWrite } from '@/domain/ports/admin-enrollment-request.repository'
import type {
  EnrollmentRequestAdminState,
  EnrollmentRequestOptionAdminState,
  EnrollmentRequestStatus,
} from '@/domain/ports/enrollment-request.repository'
import { db } from '@/infrastructure/database/prisma'
import { createPrismaAdminEnrollmentRequestRepository } from '@/infrastructure/database/repositories/prisma-admin-enrollment-request.repository'
import { createPrismaAdminUserRepository } from '@/infrastructure/database/repositories/prisma-admin-user.repository'
import { createEnrollmentRepository } from '@/infrastructure/database/repositories/prisma-enrollment.repository'
import { createEnrollmentRequestRepository } from '@/infrastructure/database/repositories/prisma-enrollment-request.repository'

import {
  createTestUsers,
  deleteTestUsers,
  describeDb,
  listClasses,
  listOccurrenceDetails,
  type ClassRow,
  type OccurrenceDetails,
  type OccurrenceKey,
} from './support/db-test-utils'

// Exercises the real Prisma implementation of the admin enrollment-request
// repository: scope filtering, pagination, per-option decisions, cancellation
// and the enrollment mutations made when a request is accepted. Needs a seeded
// PostgreSQL database; run with `bun run test:db`.
const ADMIN_ID = '900200001'
const STUDENT_ID = '900200002'
const OTHER_STUDENT_ID = '900200003'

type OptionInput = { occurrence: OccurrenceDetails; enrolling: boolean; adminState?: EnrollmentRequestOptionAdminState }

describeDb('admin enrollment request repository against the database', () => {
  const adminRepository = createPrismaAdminEnrollmentRequestRepository({ db })
  const studentRequests = createEnrollmentRequestRepository({ db })
  const adminUsers = createPrismaAdminUserRepository({ db })
  const enrollmentRepository = createEnrollmentRepository({ db })
  const cancelEnrollmentRequestOption = createCancelEnrollmentRequestOption({ enrollmentRequests: studentRequests })
  const withdrawEnrollmentRequest = createWithdrawEnrollmentRequest({ enrollmentRequests: studentRequests })
  const TEST_USER_IDS = [ADMIN_ID, STUDENT_ID, OTHER_STUDENT_ID]

  // Most tests exercise the repository directly; the schedule marker tests use
  // a real `EnsureEnrollments`. A stub that reports the schedule as initialized
  // keeps the use-case focused on the decision without touching Sigarra.
  const noSync: EnsureEnrollments = async () => ({ kind: 'initialized' })
  const acceptEnrollmentRequest = createAcceptAdminEnrollmentRequest({
    adminEnrollmentRequests: adminRepository,
    ensureEnrollments: noSync,
  })
  const rejectEnrollmentRequest = createRejectAdminEnrollmentRequest({
    adminEnrollmentRequests: adminRepository,
    ensureEnrollments: noSync,
  })

  const removeAdminChanges = async () => {
    await db.orm.public.UserAdminChange.where((change) => change.userId.in(TEST_USER_IDS)).deleteAll()
    await db.orm.public.UserAdminChange.where((change) => change.changedById.in(TEST_USER_IDS)).deleteAll()
  }
  let scopeOccurrence: OccurrenceDetails
  let secondInScopeOccurrence: OccurrenceDetails
  let emptyOccurrence: OccurrenceDetails
  let outOfScopeOccurrence: OccurrenceDetails
  let scopeClasses: ClassRow[]
  let outOfScopeClasses: ClassRow[]

  const occurrenceKey = (occurrence: OccurrenceKey) => `${occurrence.id}:${occurrence.year}`

  const required = (candidate: OccurrenceDetails | undefined, message: string): OccurrenceDetails => {
    if (!candidate) throw new Error(message)
    return candidate
  }

  beforeAll(async () => {
    const occurrences = await listOccurrenceDetails()
    const classes = await listClasses()

    const classesByOccurrence = new Map<string, ClassRow[]>()
    for (const classRow of classes) {
      const key = `${classRow.occurrenceId}:${classRow.occurrenceYear}`
      const assigned = classesByOccurrence.get(key)
      if (assigned) assigned.push(classRow)
      else classesByOccurrence.set(key, [classRow])
    }
    const classesOf = (occurrence: OccurrenceKey) => classesByOccurrence.get(occurrenceKey(occurrence)) ?? []

    scopeOccurrence = required(
      occurrences.find((occurrence) => classesOf(occurrence).length >= 2),
      'Seed a demo occurrence with at least two classes',
    )
    secondInScopeOccurrence = required(
      occurrences.find(
        (occurrence) =>
          occurrence.id !== scopeOccurrence.id &&
          occurrence.courseId !== scopeOccurrence.courseId &&
          occurrence.courseUnitYear !== scopeOccurrence.courseUnitYear,
      ),
      'Seed an occurrence in another course and curricular year',
    )
    emptyOccurrence = required(
      occurrences.find(
        (occurrence) =>
          ![scopeOccurrence.id, secondInScopeOccurrence.id].includes(occurrence.id) &&
          classesOf(occurrence).length === 0,
      ),
      'Seed an occurrence without classes',
    )
    outOfScopeOccurrence = required(
      occurrences.find(
        (occurrence) =>
          ![scopeOccurrence.id, secondInScopeOccurrence.id, emptyOccurrence.id].includes(occurrence.id) &&
          classesOf(occurrence).length >= 1,
      ),
      'Seed a fourth occurrence with a class',
    )

    scopeClasses = classesOf(scopeOccurrence)
    outOfScopeClasses = classesOf(outOfScopeOccurrence)
  })

  beforeEach(async () => {
    await db.orm.public.EnrollmentRequest.where((request) =>
      request.userId.in([ADMIN_ID, STUDENT_ID, OTHER_STUDENT_ID]),
    ).deleteAll()
    await db.orm.public.Enrollment.where((enrollment) =>
      enrollment.userId.in([ADMIN_ID, STUDENT_ID, OTHER_STUDENT_ID]),
    ).deleteAll()
    await db.orm.public.AdminOccurrence.where((scope) => scope.userId.in([ADMIN_ID, OTHER_STUDENT_ID])).deleteAll()
    await db.orm.public.AdminCourse.where((scope) => scope.userId.in([ADMIN_ID, OTHER_STUDENT_ID])).deleteAll()
    await removeAdminChanges()
    await db.orm.public.User.where((user) => user.id.in(TEST_USER_IDS)).deleteAll()

    await createTestUsers([
      { id: ADMIN_ID, name: 'Admin Test' },
      { id: STUDENT_ID, name: 'Student Test' },
      { id: OTHER_STUDENT_ID, name: 'Other Student Test' },
    ])
    await db.orm.public.User.where({ id: ADMIN_ID }).update({ role: 'ADMIN' })
    await db.orm.public.AdminOccurrence.createAll(
      [scopeOccurrence, secondInScopeOccurrence, emptyOccurrence].map((occurrence) => ({
        userId: ADMIN_ID,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
      })),
    )
  })

  afterAll(async () => {
    await db.orm.public.EnrollmentRequest.where((request) =>
      request.userId.in([ADMIN_ID, STUDENT_ID, OTHER_STUDENT_ID]),
    ).deleteAll()
    await db.orm.public.Enrollment.where((enrollment) =>
      enrollment.userId.in([ADMIN_ID, STUDENT_ID, OTHER_STUDENT_ID]),
    ).deleteAll()
    await db.orm.public.AdminOccurrence.where((scope) => scope.userId.in([ADMIN_ID, OTHER_STUDENT_ID])).deleteAll()
    await db.orm.public.AdminCourse.where((scope) => scope.userId.in([ADMIN_ID, OTHER_STUDENT_ID])).deleteAll()
    await removeAdminChanges()
    await deleteTestUsers(TEST_USER_IDS)
  })

  async function addRequest({
    id,
    userId = STUDENT_ID,
    createdAt = '2026-02-01T00:00:00Z',
    status = 'PENDING',
    adminState = 'UNTREATED',
    options,
  }: {
    id: string
    userId?: string
    createdAt?: string
    status?: EnrollmentRequestStatus
    adminState?: EnrollmentRequestAdminState
    options: OptionInput[]
  }): Promise<void> {
    await db.orm.public.EnrollmentRequest.create({
      id,
      userId,
      status,
      adminState,
      createdAt: Temporal.Instant.from(createdAt),
    })
    await db.orm.public.EnrollmentRequestOption.createAll(
      options.map(({ occurrence, enrolling, adminState: optionState }) => ({
        requestId: id,
        occurrenceId: occurrence.id,
        occurrenceYear: occurrence.year,
        enrolling,
        adminState: optionState ?? 'UNTREATED',
      })),
    )
  }

  const enroll = (userId: string, classId: number) => db.orm.public.Enrollment.create({ userId, classId })

  const enrollmentsOf = async (userId: string) =>
    db.orm.public.Enrollment.where({ userId })
      .select('classId')
      .orderBy((enrollment) => enrollment.classId.asc())
      .all()

  const markerOf = async (userId: string) =>
    (await db.orm.public.User.where({ id: userId }).select('enrollmentsSyncedAt').first())?.enrollmentsSyncedAt ?? null

  const syncReturning = (classRows: ClassRow[]) => {
    let fetches = 0
    const sync = {
      fetchEnrollments: async () => {
        fetches++
        return classRows.map((classRow) => ({
          occurrenceId: classRow.occurrenceId,
          occurrenceYear: classRow.occurrenceYear,
          className: classRow.name,
        }))
      },
    }
    return { sync, fetches: () => fetches }
  }

  const refreshFrom = (classRows: ClassRow[]) =>
    createEnsureEnrollments({
      sync: syncReturning(classRows).sync,
      enrollments: enrollmentRepository,
      ttlMinutes: 0,
    })(STUDENT_ID)

  // Gives `OTHER_STUDENT_ID` a second admin with a scope in `outOfScopeOccurrence`.
  const makeOtherAdmin = async () => {
    await db.orm.public.User.where({ id: OTHER_STUDENT_ID }).update({ role: 'ADMIN' })
    await db.orm.public.AdminOccurrence.create({
      userId: OTHER_STUDENT_ID,
      occurrenceId: outOfScopeOccurrence.id,
      occurrenceYear: outOfScopeOccurrence.year,
    })
  }

  const totalFor = async (filters: {
    activeStates?: EnrollmentRequestAdminState[]
    activeCourse?: number
    activeCurricularYear?: number
  }): Promise<number> => (await adminRepository.findForAdmin(ADMIN_ID, { page: 1, pageSize: 50, ...filters })).total

  it('lists only requests with an option in scope and hides the out-of-scope options', async () => {
    await addRequest({
      id: 'req-in',
      createdAt: '2026-02-01T00:00:00Z',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })
    await addRequest({
      id: 'req-mixed',
      createdAt: '2026-02-02T00:00:00Z',
      options: [
        { occurrence: scopeOccurrence, enrolling: true },
        { occurrence: outOfScopeOccurrence, enrolling: false },
      ],
    })
    await addRequest({
      id: 'req-out',
      createdAt: '2026-02-03T00:00:00Z',
      options: [{ occurrence: outOfScopeOccurrence, enrolling: true }],
    })

    const page = await adminRepository.findForAdmin(ADMIN_ID, { page: 1, pageSize: 20 })

    expect(page.requests.map((request) => request.id)).toEqual(['req-mixed', 'req-in'])
    expect(page).toMatchObject({ page: 1, pageSize: 20, total: 2, totalPages: 1 })
    const mixed = page.requests.find((request) => request.id === 'req-mixed')
    expect(mixed?.options.map((option) => option.occurrence.id)).toEqual([scopeOccurrence.id])
    expect(mixed?.canDecide).toBe(true)
    expect(mixed?.userName).toBe('Student Test')
    expect(page.requests.find((request) => request.id === 'req-in')?.canDecide).toBe(true)
  })

  it('regression #1180: treats every occurrence of a course in AdminCourse scope as in scope', async () => {
    await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).deleteAll()
    await db.orm.public.AdminCourse.create({ userId: ADMIN_ID, courseId: scopeOccurrence.courseId })
    await addRequest({
      id: 'req-course-in',
      createdAt: '2026-02-02T00:00:00Z',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })
    await addRequest({
      id: 'req-course-out',
      createdAt: '2026-02-03T00:00:00Z',
      options: [{ occurrence: secondInScopeOccurrence, enrolling: true }],
    })

    const page = await adminRepository.findForAdmin(ADMIN_ID, { page: 1, pageSize: 20 })
    const ids = page.requests.map((request) => request.id)
    expect(ids).toContain('req-course-in')
    expect(ids).not.toContain('req-course-out')
    expect(page.requests.find((request) => request.id === 'req-course-in')?.canDecide).toBe(true)
    expect(await adminRepository.resolveDecisionTarget(ADMIN_ID, 'req-course-out')).toEqual({ kind: 'forbidden' })
    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-course-in')).kind).toBe('ok')
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])
  })

  it('lists every request for a SUPERUSER, including occurrences outside any scope', async () => {
    await addRequest({ id: 'req-out', options: [{ occurrence: outOfScopeOccurrence, enrolling: true }] })

    const page = await adminRepository.findForAdmin(ADMIN_ID, { page: 1, pageSize: 20 }, true)

    expect(page.requests.map((request) => request.id)).toContain('req-out')
    const listed = page.requests.find((request) => request.id === 'req-out')
    expect(listed?.canDecide).toBe(true)
    expect(listed?.options.map((option) => option.occurrence.id)).toEqual([outOfScopeOccurrence.id])
  })

  it('returns an empty page for an admin with no occurrence scope', async () => {
    await addRequest({ id: 'req-in', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    const page = await adminRepository.findForAdmin('900299999', { page: 1, pageSize: 20 })

    expect(page).toEqual({ requests: [], page: 1, pageSize: 20, total: 0, totalPages: 0 })
  })

  it('does not list withdrawn requests', async () => {
    await addRequest({
      id: 'req-cancelled',
      status: 'CANCELLED',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })

    const page = await adminRepository.findForAdmin(ADMIN_ID, { page: 1, pageSize: 20 })

    expect(page.requests).toEqual([])
    expect(page.total).toBe(0)
  })

  it('filters by state, course and curricular year on the same option', async () => {
    await addRequest({
      id: 'req-untreated',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })
    await addRequest({
      id: 'req-awaiting',
      adminState: 'AWAITING_INFORMATION',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })
    await addRequest({
      id: 'req-rejected',
      adminState: 'REJECTED',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })
    await addRequest({
      id: 'req-two',
      createdAt: '2026-02-04T00:00:00Z',
      options: [
        { occurrence: scopeOccurrence, enrolling: true },
        { occurrence: secondInScopeOccurrence, enrolling: true },
      ],
    })

    expect(await totalFor({ activeStates: ['UNTREATED'] })).toBe(2)
    expect(await totalFor({ activeStates: ['UNTREATED', 'AWAITING_INFORMATION'] })).toBe(3)
    expect(await totalFor({ activeStates: ['REJECTED'] })).toBe(1)

    expect(await totalFor({ activeCourse: scopeOccurrence.courseId })).toBe(4)
    expect(await totalFor({ activeCourse: secondInScopeOccurrence.courseId })).toBe(1)
    expect(await totalFor({ activeCurricularYear: scopeOccurrence.courseUnitYear })).toBe(4)
    expect(await totalFor({ activeCurricularYear: secondInScopeOccurrence.courseUnitYear })).toBe(1)

    const usedCourseIds = new Set([
      scopeOccurrence.courseId,
      secondInScopeOccurrence.courseId,
      emptyOccurrence.courseId,
      outOfScopeOccurrence.courseId,
    ])
    let missingCourseId = 1
    while (usedCourseIds.has(missingCourseId)) missingCourseId++

    const usedUnitYears = new Set([
      scopeOccurrence.courseUnitYear,
      secondInScopeOccurrence.courseUnitYear,
      emptyOccurrence.courseUnitYear,
      outOfScopeOccurrence.courseUnitYear,
    ])
    let missingUnitYear = 1
    while (usedUnitYears.has(missingUnitYear)) missingUnitYear++

    expect(await totalFor({ activeCourse: missingCourseId })).toBe(0)
    expect(await totalFor({ activeCurricularYear: missingUnitYear })).toBe(0)

    // The course and the year have to match on one option, not across two.
    expect(
      await totalFor({
        activeCourse: scopeOccurrence.courseId,
        activeCurricularYear: secondInScopeOccurrence.courseUnitYear,
      }),
    ).toBe(0)
    expect(
      await totalFor({
        activeCourse: scopeOccurrence.courseId,
        activeCurricularYear: scopeOccurrence.courseUnitYear,
      }),
    ).toBe(4)
  })

  it('orders newest first with a stable id tiebreak and paginates', async () => {
    await addRequest({
      id: 'req-a',
      createdAt: '2026-02-01T00:00:00Z',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })
    await addRequest({
      id: 'req-b',
      createdAt: '2026-02-01T00:00:00Z',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })
    await addRequest({
      id: 'req-c',
      createdAt: '2026-02-02T00:00:00Z',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })

    const first = await adminRepository.findForAdmin(ADMIN_ID, { page: 1, pageSize: 2 })
    expect(first.requests.map((request) => request.id)).toEqual(['req-c', 'req-b'])
    expect(first).toMatchObject({ page: 1, pageSize: 2, total: 3, totalPages: 2 })

    const second = await adminRepository.findForAdmin(ADMIN_ID, { page: 2, pageSize: 2 })
    expect(second.requests.map((request) => request.id)).toEqual(['req-a'])
    expect(second).toMatchObject({ page: 2, total: 3, totalPages: 2 })

    const beyond = await adminRepository.findForAdmin(ADMIN_ID, { page: 3, pageSize: 2 })
    expect(beyond.requests).toEqual([])
  })

  it('returns the admin scope and a full request with the student name', async () => {
    await addRequest({ id: 'req-full', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    expect(await adminRepository.findScopeForAdmin(ADMIN_ID)).toEqual([
      { occurrenceId: scopeOccurrence.id, occurrenceYear: scopeOccurrence.year },
      { occurrenceId: secondInScopeOccurrence.id, occurrenceYear: secondInScopeOccurrence.year },
      { occurrenceId: emptyOccurrence.id, occurrenceYear: emptyOccurrence.year },
    ])
    expect(await adminRepository.findByIdForAdmin('req-full')).toMatchObject({
      id: 'req-full',
      userId: STUDENT_ID,
      userName: 'Student Test',
      options: [
        {
          occurrence: { id: scopeOccurrence.id, year: scopeOccurrence.year },
          adminState: 'UNTREATED',
        },
      ],
    })
  })

  it('accepts through the use-case: state and enrollment writes are applied once', async () => {
    await addRequest({ id: 'req-accept', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    const decision = await acceptEnrollmentRequest(ADMIN_ID, 'req-accept')

    expect(decision.kind).toBe('ok')
    if (decision.kind !== 'ok') return
    expect(decision.request).toMatchObject({
      id: 'req-accept',
      status: 'ACCEPTED',
      adminState: 'TREATED',
      userName: 'Student Test',
    })
    expect(decision.request.options).toMatchObject([{ adminState: 'TREATED' }])
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])

    // A second decision is refused and does not write anything else.
    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-accept')).toEqual({ kind: 'not-pending' })
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])
  })

  it('loads a brand-new student schedule from Sigarra before accepting, so their first page shows the full timetable', async () => {
    const syncedClass = outOfScopeClasses[0]!
    const { sync, fetches } = syncReturning([syncedClass])
    const ensure = createEnsureEnrollments({ sync, enrollments: enrollmentRepository, log: { warn: () => {} } })
    const accept = createAcceptAdminEnrollmentRequest({
      adminEnrollmentRequests: adminRepository,
      ensureEnrollments: ensure,
    })
    await addRequest({ id: 'req-brand-new', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    const decision = await accept(ADMIN_ID, 'req-brand-new')

    expect(decision.kind).toBe('ok')
    expect(fetches()).toBe(1)
    const expected = [{ classId: syncedClass.id }, { classId: scopeClasses[0]!.id }].sort(
      (a, b) => a.classId - b.classId,
    )
    expect(await enrollmentsOf(STUDENT_ID)).toEqual(expected)
    expect(await markerOf(STUDENT_ID)).not.toBeNull()

    // Opening the schedule afterwards uses the initialized rows and the full
    // timetable (synced classes plus the accepted request) is visible.
    const getSchedule = createGetSchedule({ enrollments: enrollmentRepository, ensureEnrollments: ensure })
    const schedule = await getSchedule(STUDENT_ID)
    expect(schedule.map((entry) => entry.classId).sort((a, b) => a - b)).toEqual(expected.map((row) => row.classId))
    expect(fetches()).toBe(1)
  })

  it('does not mark a never-loaded student as initialized when accepting directly without pre-sync', async () => {
    await addRequest({ id: 'req-direct', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-direct')).kind).toBe('ok')
    expect(await markerOf(STUDENT_ID)).toBeNull()
  })

  it('accepts a request that is awaiting information', async () => {
    await addRequest({
      id: 'req-awaiting',
      adminState: 'AWAITING_INFORMATION',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })

    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-awaiting')).toMatchObject({
      kind: 'ok',
      request: { status: 'ACCEPTED', adminState: 'TREATED' },
    })
  })

  it('does not add a second enrollment when the student already holds a class', async () => {
    await enroll(STUDENT_ID, scopeClasses[1]!.id)
    await addRequest({ id: 'req-already', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    const decision = await acceptEnrollmentRequest(ADMIN_ID, 'req-already')

    expect(decision.kind).toBe('ok')
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[1]!.id }])
  })

  it('removes only the dropped occurrence enrollments for that student', async () => {
    await enroll(STUDENT_ID, scopeClasses[0]!.id)
    await enroll(STUDENT_ID, scopeClasses[1]!.id)
    await enroll(STUDENT_ID, outOfScopeClasses[0]!.id)
    await enroll(OTHER_STUDENT_ID, scopeClasses[0]!.id)
    await db.orm.public.User.where({ id: STUDENT_ID }).update({
      enrollmentsSyncedAt: Temporal.Instant.from('2026-02-01T00:00:00Z'),
    })
    await addRequest({ id: 'req-drop', options: [{ occurrence: scopeOccurrence, enrolling: false }] })

    const decision = await acceptEnrollmentRequest(ADMIN_ID, 'req-drop')

    expect(decision.kind).toBe('ok')
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: outOfScopeClasses[0]!.id }])
    expect(await enrollmentsOf(OTHER_STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])
    // The accepted drop owns the student's schedule locally: stamp the
    // first-visit marker so a routine GET does not restore the dropped class.
    expect(await markerOf(STUDENT_ID)).not.toBeNull()
  })

  it('applies a drop for a brand-new student after loading their schedule, and their next visit keeps it dropped', async () => {
    const { sync, fetches } = syncReturning([scopeClasses[0]!, outOfScopeClasses[0]!])
    const ensure = createEnsureEnrollments({ sync, enrollments: enrollmentRepository, log: { warn: () => {} } })
    const accept = createAcceptAdminEnrollmentRequest({
      adminEnrollmentRequests: adminRepository,
      ensureEnrollments: ensure,
    })
    await addRequest({ id: 'req-drop-new', options: [{ occurrence: scopeOccurrence, enrolling: false }] })

    expect((await accept(ADMIN_ID, 'req-drop-new')).kind).toBe('ok')
    expect(fetches()).toBe(1)
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: outOfScopeClasses[0]!.id }])
    expect(await markerOf(STUDENT_ID)).not.toBeNull()

    const getSchedule = createGetSchedule({ enrollments: enrollmentRepository, ensureEnrollments: ensure })
    const schedule = await getSchedule(STUDENT_ID)
    expect(schedule.map((entry) => entry.classId)).toEqual([outOfScopeClasses[0]!.id])
    expect(fetches()).toBe(1)
  })

  it('stamps the marker for a student initialized only by existing rows before dropping their last class', async () => {
    await enroll(STUDENT_ID, scopeClasses[0]!.id)
    await enroll(STUDENT_ID, outOfScopeClasses[0]!.id)
    const { sync, fetches } = syncReturning([scopeClasses[0]!, outOfScopeClasses[0]!])
    const ensure = createEnsureEnrollments({ sync, enrollments: enrollmentRepository, log: { warn: () => {} } })
    const accept = createAcceptAdminEnrollmentRequest({
      adminEnrollmentRequests: adminRepository,
      ensureEnrollments: ensure,
    })
    await addRequest({ id: 'req-drop-rows', options: [{ occurrence: scopeOccurrence, enrolling: false }] })

    expect((await accept(ADMIN_ID, 'req-drop-rows')).kind).toBe('ok')
    // Existing rows already meant initialized, so ensure did not need Sigarra.
    expect(fetches()).toBe(0)
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: outOfScopeClasses[0]!.id }])
    expect(await markerOf(STUDENT_ID)).not.toBeNull()

    const getSchedule = createGetSchedule({ enrollments: enrollmentRepository, ensureEnrollments: ensure })
    expect((await getSchedule(STUDENT_ID)).map((entry) => entry.classId)).toEqual([outOfScopeClasses[0]!.id])
    expect(fetches()).toBe(0)
  })

  it('keeps an accepted enrollment that Sigarra does not show yet while refreshing the other occurrences', async () => {
    await enroll(STUDENT_ID, outOfScopeClasses[0]!.id)
    await addRequest({ id: 'req-ahead', options: [{ occurrence: scopeOccurrence, enrolling: true }] })
    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-ahead')).kind).toBe('ok')
    const expected = [{ classId: scopeClasses[0]!.id }]

    // Sigarra has neither the accepted class nor the old one any more.
    const { sync, fetches } = syncReturning([])
    const ensure = createEnsureEnrollments({ sync, enrollments: enrollmentRepository, ttlMinutes: 0 })
    await ensure(STUDENT_ID)

    expect(fetches()).toBe(1)
    expect(await enrollmentsOf(STUDENT_ID)).toEqual(expected)
  })

  it('takes the class Sigarra assigned once it shows an accepted enrollment', async () => {
    await enroll(STUDENT_ID, outOfScopeClasses[0]!.id)
    await addRequest({ id: 'req-caught-up', options: [{ occurrence: scopeOccurrence, enrolling: true }] })
    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-caught-up')).kind).toBe('ok')

    const { sync } = syncReturning([scopeClasses[1]!])
    await createEnsureEnrollments({ sync, enrollments: enrollmentRepository, ttlMinutes: 0 })(STUDENT_ID)

    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[1]!.id }])
  })

  it('does not restore an accepted drop that Sigarra still lists', async () => {
    await enroll(STUDENT_ID, scopeClasses[0]!.id)
    await enroll(STUDENT_ID, outOfScopeClasses[0]!.id)
    await addRequest({ id: 'req-drop-ahead', options: [{ occurrence: scopeOccurrence, enrolling: false }] })
    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-drop-ahead')).kind).toBe('ok')

    const { sync, fetches } = syncReturning([scopeClasses[0]!, outOfScopeClasses[0]!])
    await createEnsureEnrollments({ sync, enrollments: enrollmentRepository, ttlMinutes: 0 })(STUDENT_ID)

    expect(fetches()).toBe(1)
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: outOfScopeClasses[0]!.id }])
  })

  it('follows Sigarra when it removes an accepted enrollment it had already shown', async () => {
    await enroll(STUDENT_ID, outOfScopeClasses[0]!.id)
    await addRequest({ id: 'req-reversed', options: [{ occurrence: scopeOccurrence, enrolling: true }] })
    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-reversed')).kind).toBe('ok')

    await refreshFrom([scopeClasses[0]!, outOfScopeClasses[0]!])
    await refreshFrom([outOfScopeClasses[0]!])

    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: outOfScopeClasses[0]!.id }])
  })

  it('follows Sigarra when it re-enrolls the student after showing an accepted drop', async () => {
    await enroll(STUDENT_ID, scopeClasses[0]!.id)
    await addRequest({ id: 'req-drop-reversed', options: [{ occurrence: scopeOccurrence, enrolling: false }] })
    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-drop-reversed')).kind).toBe('ok')

    await refreshFrom([])
    await refreshFrom([scopeClasses[0]!])

    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])
  })

  it('follows Sigarra again when it never shows an accepted enrollment within the time limit', async () => {
    await enroll(STUDENT_ID, outOfScopeClasses[0]!.id)
    await addRequest({ id: 'req-expired', options: [{ occurrence: scopeOccurrence, enrolling: true }] })
    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-expired')).kind).toBe('ok')
    const refreshAcceptedDaysAgo = async (days: number) => {
      await db.orm.public.EnrollmentRequestOption.where({ requestId: 'req-expired' }).updateAndCount({
        decidedAt: Temporal.Now.instant().subtract({ hours: days * 24 }),
      })
      await refreshFrom([])
      return enrollmentsOf(STUDENT_ID)
    }

    expect(await refreshAcceptedDaysAgo(6)).toEqual([{ classId: scopeClasses[0]!.id }])
    expect(await refreshAcceptedDaysAgo(8)).toEqual([])
  })

  it('does not protect an accepted enrollment the student already had', async () => {
    await enroll(STUDENT_ID, scopeClasses[0]!.id)
    await addRequest({ id: 'req-no-op', options: [{ occurrence: scopeOccurrence, enrolling: true }] })
    expect((await acceptEnrollmentRequest(ADMIN_ID, 'req-no-op')).kind).toBe('ok')

    await refreshFrom([])

    expect(await enrollmentsOf(STUDENT_ID)).toEqual([])
  })

  it('refuses an enrolling request when an occurrence has no classes, changing nothing', async () => {
    await addRequest({
      id: 'req-no-classes',
      options: [
        { occurrence: scopeOccurrence, enrolling: true },
        { occurrence: emptyOccurrence, enrolling: true },
      ],
    })

    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-no-classes')).toEqual({
      kind: 'occurrence-has-no-classes',
    })

    const request = await db.orm.public.EnrollmentRequest.where({ id: 'req-no-classes' }).first()
    expect(request).toMatchObject({ status: 'PENDING', adminState: 'UNTREATED' })
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([])
  })

  it('decides only the options in my scope and leaves the rest to the other admin', async () => {
    await makeOtherAdmin()
    await addRequest({
      id: 'req-mixed-decision',
      options: [
        { occurrence: scopeOccurrence, enrolling: true },
        { occurrence: outOfScopeOccurrence, enrolling: true },
      ],
    })

    // The first admin accepts their occurrence; the other option still waits.
    const partial = await acceptEnrollmentRequest(ADMIN_ID, 'req-mixed-decision')
    expect(partial).toMatchObject({
      kind: 'ok',
      request: { id: 'req-mixed-decision', status: 'PENDING', adminState: 'PARTIALLY_TREATED' },
    })
    if (partial.kind !== 'ok') return
    expect(partial.request.options).toMatchObject([{ occurrence: { id: scopeOccurrence.id }, adminState: 'TREATED' }])
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])

    // The second admin finishes their own occurrence: the request is accepted.
    const completed = await acceptEnrollmentRequest(OTHER_STUDENT_ID, 'req-mixed-decision')
    expect(completed).toMatchObject({
      kind: 'ok',
      request: { id: 'req-mixed-decision', status: 'ACCEPTED', adminState: 'TREATED' },
    })
    if (completed.kind !== 'ok') return
    // Each decision response shows only the options inside that admin's scope.
    expect(completed.request.options).toMatchObject([
      { occurrence: { id: outOfScopeOccurrence.id }, adminState: 'TREATED' },
    ])
    expect(await enrollmentsOf(STUDENT_ID)).toEqual(
      [{ classId: scopeClasses[0]!.id }, { classId: outOfScopeClasses[0]!.id }].sort((a, b) => a.classId - b.classId),
    )
  })

  it('lets a SUPERUSER decide options outside any scope', async () => {
    await addRequest({ id: 'req-super', options: [{ occurrence: outOfScopeOccurrence, enrolling: true }] })
    await db.orm.public.User.where({ id: ADMIN_ID }).update({ role: 'SUPERUSER' })

    const accepted = await acceptEnrollmentRequest(ADMIN_ID, 'req-super')
    expect(accepted).toMatchObject({
      kind: 'ok',
      request: { status: 'ACCEPTED', adminState: 'TREATED' },
    })
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: outOfScopeClasses[0]!.id }])
  })

  it('returns every option to a SUPERUSER in a decision response', async () => {
    await addRequest({
      id: 'req-super-mixed',
      options: [
        { occurrence: scopeOccurrence, enrolling: true },
        { occurrence: outOfScopeOccurrence, enrolling: false },
      ],
    })
    await db.orm.public.User.where({ id: ADMIN_ID }).update({ role: 'SUPERUSER' })

    const accepted = await acceptEnrollmentRequest(ADMIN_ID, 'req-super-mixed')
    expect(accepted.kind).toBe('ok')
    if (accepted.kind !== 'ok') return
    expect(accepted.request.options.map((option) => option.occurrence.id).sort()).toEqual(
      [scopeOccurrence.id, outOfScopeOccurrence.id].sort(),
    )
  })

  it('lets the two admins end the same request as PARTIALLY_ACCEPTED', async () => {
    await makeOtherAdmin()
    await addRequest({
      id: 'req-split',
      options: [
        { occurrence: scopeOccurrence, enrolling: true },
        { occurrence: outOfScopeOccurrence, enrolling: true },
      ],
    })

    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-split')).toMatchObject({
      kind: 'ok',
      request: { id: 'req-split', status: 'PENDING', adminState: 'PARTIALLY_TREATED' },
    })
    expect(await rejectEnrollmentRequest(OTHER_STUDENT_ID, 'req-split')).toMatchObject({
      kind: 'ok',
      request: { id: 'req-split', status: 'PARTIALLY_ACCEPTED', adminState: 'TREATED' },
    })
  })

  it('rejects my options, closing the request and leaving enrollments untouched', async () => {
    await enroll(STUDENT_ID, scopeClasses[0]!.id)
    await addRequest({ id: 'req-reject', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    const decision = await rejectEnrollmentRequest(ADMIN_ID, 'req-reject')

    expect(decision.kind).toBe('ok')
    if (decision.kind !== 'ok') return
    expect(decision.request).toMatchObject({ id: 'req-reject', status: 'REJECTED', adminState: 'TREATED' })
    expect(decision.request.options).toMatchObject([{ adminState: 'REJECTED' }])
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])

    expect(await rejectEnrollmentRequest(ADMIN_ID, 'req-reject')).toEqual({ kind: 'not-pending' })
    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-reject')).toEqual({ kind: 'not-pending' })
  })

  it('cancels a waiting option and closes the request when the last one goes', async () => {
    await addRequest({
      id: 'req-cancel',
      options: [
        { occurrence: scopeOccurrence, enrolling: true },
        { occurrence: outOfScopeOccurrence, enrolling: true },
      ],
    })

    const first = await cancelEnrollmentRequestOption(
      STUDENT_ID,
      'req-cancel',
      scopeOccurrence.id,
      scopeOccurrence.year,
    )
    expect(first).toMatchObject({
      kind: 'ok',
      request: { id: 'req-cancel', status: 'PENDING', adminState: 'UNTREATED' },
    })
    if (first.kind !== 'ok') return
    expect(first.request.options).toMatchObject([
      { occurrence: { id: scopeOccurrence.id }, adminState: 'CANCELLED' },
      { occurrence: { id: outOfScopeOccurrence.id }, adminState: 'UNTREATED' },
    ])

    const second = await cancelEnrollmentRequestOption(
      STUDENT_ID,
      'req-cancel',
      outOfScopeOccurrence.id,
      outOfScopeOccurrence.year,
    )
    expect(second).toMatchObject({ kind: 'ok', request: { id: 'req-cancel', status: 'CANCELLED' } })

    // Nothing waits for a decision anymore, so the admins cannot act on it.
    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-cancel')).toEqual({ kind: 'not-pending' })
  })

  it('refuses to cancel a decided option and to withdraw a partially decided request', async () => {
    await makeOtherAdmin()
    await addRequest({
      id: 'req-partial',
      options: [
        { occurrence: scopeOccurrence, enrolling: true },
        { occurrence: outOfScopeOccurrence, enrolling: true },
      ],
    })
    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-partial')).toMatchObject({ kind: 'ok' })

    // The accepted occurrence is final for the student.
    expect(
      await cancelEnrollmentRequestOption(STUDENT_ID, 'req-partial', scopeOccurrence.id, scopeOccurrence.year),
    ).toEqual({ kind: 'option-already-decided' })
    // And the whole request cannot be called "cancelled" anymore.
    expect(await withdrawEnrollmentRequest(STUDENT_ID, 'req-partial')).toEqual({ kind: 'partially-decided' })

    // The option that still waits can be cancelled on its own.
    expect(
      await cancelEnrollmentRequestOption(
        STUDENT_ID,
        'req-partial',
        outOfScopeOccurrence.id,
        outOfScopeOccurrence.year,
      ),
    ).toMatchObject({
      kind: 'ok',
      request: { status: 'ACCEPTED', adminState: 'TREATED' },
    })
  })

  it('frees a decided occurrence for a new request', async () => {
    await addRequest({ id: 'req-free', options: [{ occurrence: scopeOccurrence, enrolling: true }] })
    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-free')).toMatchObject({ kind: 'ok' })

    // The decided option no longer blocks a new intent for the occurrence, so
    // the student can ask to drop the course unit they were accepted into.
    const outcome = await studentRequests.create({
      userId: STUDENT_ID,
      options: [{ occurrenceId: scopeOccurrence.id, occurrenceYear: scopeOccurrence.year, enrolling: false }],
    })
    expect(outcome.kind).toBe('created')
  })

  it('removes every class of a dropped occurrence on accept', async () => {
    await addRequest({
      id: 'req-drop-all',
      options: [{ occurrence: scopeOccurrence, enrolling: false }],
    })
    await db.orm.public.Enrollment.createAll(
      scopeClasses.map((classRow) => ({ userId: STUDENT_ID, classId: classRow.id })),
    )

    const accepted = await acceptEnrollmentRequest(ADMIN_ID, 'req-drop-all')

    expect(accepted).toMatchObject({
      kind: 'ok',
      request: { status: 'ACCEPTED', adminState: 'TREATED' },
    })
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([])
  })

  it('removes a class added and enrolled after the drop was planned, before the student lock', async () => {
    let addedClassId: number | null = null
    const racingRepository = {
      ...adminRepository,
      async applyDecision(write: AdminEnrollmentDecisionWrite) {
        if (addedClassId === null) {
          const [addedClass] = await db.orm.public.Class.createAll([
            {
              occurrenceId: scopeOccurrence.id,
              occurrenceYear: scopeOccurrence.year,
              name: `DB Admin Drop Race ${Date.now()}`,
            },
          ])
          addedClassId = addedClass!.id
          await enroll(STUDENT_ID, addedClassId)
        }
        return adminRepository.applyDecision(write)
      },
    }
    const acceptWithRace = createAcceptAdminEnrollmentRequest({
      adminEnrollmentRequests: racingRepository,
      ensureEnrollments: noSync,
    })

    try {
      await enroll(STUDENT_ID, scopeClasses[0]!.id)
      await addRequest({
        id: 'req-drop-race',
        options: [{ occurrence: scopeOccurrence, enrolling: false }],
      })

      const accepted = await acceptWithRace(ADMIN_ID, 'req-drop-race')

      expect(accepted).toMatchObject({
        kind: 'ok',
        request: { status: 'ACCEPTED', adminState: 'TREATED' },
      })
      expect(await enrollmentsOf(STUDENT_ID)).toEqual([])
    } finally {
      if (addedClassId !== null) {
        await db.orm.public.Enrollment.where({ classId: addedClassId }).deleteAll()
        await db.orm.public.Class.where({ id: addedClassId }).deleteAll()
      }
    }
  })

  it('answers forbidden before not-pending for an out-of-scope decided request', async () => {
    await addRequest({
      id: 'req-out-decided',
      status: 'ACCEPTED',
      adminState: 'TREATED',
      options: [{ occurrence: outOfScopeOccurrence, enrolling: true }],
    })

    expect(await adminRepository.resolveDecisionTarget(ADMIN_ID, 'req-out-decided')).toEqual({ kind: 'forbidden' })
    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-out-decided')).toEqual({ kind: 'forbidden' })
    expect(await rejectEnrollmentRequest(ADMIN_ID, 'req-out-decided')).toEqual({ kind: 'forbidden' })
  })

  it('denies decisions after the admin is demoted even though their scope rows remain', async () => {
    await addRequest({ id: 'req-demoted', options: [{ occurrence: scopeOccurrence, enrolling: true }] })
    await db.orm.public.User.where({ id: ADMIN_ID }).update({ role: 'USER' })

    expect(await adminRepository.resolveDecisionTarget(ADMIN_ID, 'req-demoted')).toEqual({ kind: 'forbidden' })
    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-demoted')).toEqual({ kind: 'forbidden' })
    expect(await rejectEnrollmentRequest(ADMIN_ID, 'req-demoted')).toEqual({ kind: 'forbidden' })

    const request = await db.orm.public.EnrollmentRequest.where({ id: 'req-demoted' }).first()
    expect(request).toMatchObject({ status: 'PENDING', adminState: 'UNTREATED' })
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([])
  })

  it('answers not-found for an unknown request and not-pending after a decision', async () => {
    expect(await acceptEnrollmentRequest(ADMIN_ID, 'missing')).toEqual({ kind: 'not-found' })
    expect(await rejectEnrollmentRequest(ADMIN_ID, 'missing')).toEqual({ kind: 'not-found' })

    await addRequest({
      id: 'req-done',
      status: 'ACCEPTED',
      adminState: 'TREATED',
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })

    expect(await acceptEnrollmentRequest(ADMIN_ID, 'req-done')).toEqual({ kind: 'not-pending' })
    expect(await rejectEnrollmentRequest(ADMIN_ID, 'req-done')).toEqual({ kind: 'not-pending' })
  })

  it('accepts cross-scoped admin requests concurrently without deadlocking', async () => {
    await makeOtherAdmin()
    await db.orm.public.AdminOccurrence.create({
      userId: OTHER_STUDENT_ID,
      occurrenceId: scopeOccurrence.id,
      occurrenceYear: scopeOccurrence.year,
    })
    await addRequest({
      id: 'req-from-other-admin',
      userId: OTHER_STUDENT_ID,
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })
    await addRequest({
      id: 'req-from-admin',
      userId: ADMIN_ID,
      options: [{ occurrence: scopeOccurrence, enrolling: true }],
    })

    const [first, second] = await Promise.all([
      acceptEnrollmentRequest(ADMIN_ID, 'req-from-other-admin'),
      acceptEnrollmentRequest(OTHER_STUDENT_ID, 'req-from-admin'),
    ])

    expect(first.kind).toBe('ok')
    expect(second.kind).toBe('ok')
  })

  it('serializes an enrollment decision with a concurrent role change to the acting superuser', async () => {
    await db.orm.public.User.where((user) => user.id.in([ADMIN_ID, OTHER_STUDENT_ID])).updateAndCount({
      role: 'SUPERUSER',
    })
    await addRequest({ id: 'req-race-role', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    const [roleChange, decision] = await Promise.all([
      adminUsers.changeRole({ actorId: OTHER_STUDENT_ID, targetUserId: ADMIN_ID, role: 'USER' }),
      acceptEnrollmentRequest(ADMIN_ID, 'req-race-role'),
    ])

    expect(roleChange.kind).toBe('ok')
    const request = await db.orm.public.EnrollmentRequest.where({ id: 'req-race-role' }).first()
    if (decision.kind === 'ok') {
      expect(request).toMatchObject({ status: 'ACCEPTED', adminState: 'TREATED' })
      expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])
    } else {
      expect(decision).toEqual({ kind: 'forbidden' })
      expect(request).toMatchObject({ status: 'PENDING', adminState: 'UNTREATED' })
      expect(await enrollmentsOf(STUDENT_ID)).toEqual([])
    }
  })

  it('serializes an enrollment decision with a concurrent occurrence scope removal from the acting superuser', async () => {
    await db.orm.public.User.where((user) => user.id.in([ADMIN_ID, OTHER_STUDENT_ID])).updateAndCount({
      role: 'SUPERUSER',
    })
    await addRequest({ id: 'req-race-scope', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    const [revoke, decision] = await Promise.all([
      adminUsers.revokeOccurrenceScope({
        actorId: OTHER_STUDENT_ID,
        targetUserId: ADMIN_ID,
        occurrenceId: scopeOccurrence.id,
        occurrenceYear: scopeOccurrence.year,
      }),
      acceptEnrollmentRequest(ADMIN_ID, 'req-race-scope'),
    ])

    expect(revoke).toEqual({ kind: 'ok' })
    const scopeRows = await db.orm.public.AdminOccurrence.where({ userId: ADMIN_ID }).all()
    expect(scopeRows.some((row) => row.occurrenceId === scopeOccurrence.id)).toBe(false)
    const request = await db.orm.public.EnrollmentRequest.where({ id: 'req-race-scope' }).first()
    if (decision.kind === 'ok') {
      expect(request).toMatchObject({ status: 'ACCEPTED', adminState: 'TREATED' })
      expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])
    } else {
      expect(decision).toEqual({ kind: 'forbidden' })
      expect(request).toMatchObject({ status: 'PENDING', adminState: 'UNTREATED' })
      expect(await enrollmentsOf(STUDENT_ID)).toEqual([])
    }
  })

  it('serializes an enrollment decision with a concurrent role change to the student', async () => {
    await db.orm.public.User.where({ id: OTHER_STUDENT_ID }).update({ role: 'SUPERUSER' })
    await addRequest({ id: 'req-race-student-role', options: [{ occurrence: scopeOccurrence, enrolling: true }] })

    const [roleChange, decision] = await Promise.all([
      adminUsers.changeRole({ actorId: OTHER_STUDENT_ID, targetUserId: STUDENT_ID, role: 'ADMIN' }),
      acceptEnrollmentRequest(ADMIN_ID, 'req-race-student-role'),
    ])

    expect(roleChange.kind).toBe('ok')
    expect(decision.kind).toBe('ok')
    expect(await enrollmentsOf(STUDENT_ID)).toEqual([{ classId: scopeClasses[0]!.id }])
  })
})
