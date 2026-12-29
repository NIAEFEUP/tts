import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { Temporal } from 'temporal-polyfill'

import { db } from '@/infrastructure/database/prisma'
import { createEnrollmentRequestRepository } from '@/infrastructure/database/repositories/prisma-enrollment-request.repository'

import {
  createTestUsers,
  deleteTestUsers,
  describeDb,
  listOccurrences,
  type OccurrenceKey,
} from './support/db-test-utils'

// Exercises the real Prisma implementation, including the duplicate check and
// the student lock that make concurrent submissions safe. Needs a seeded
// PostgreSQL database; run with `bun run test:db`.
const USER_ID = '900100001'
const UNKNOWN_USER_ID = '900100099'

describeDb('enrollment request repository against the database', () => {
  const requests = createEnrollmentRequestRepository({ db })
  let firstOccurrence: OccurrenceKey
  let secondOccurrence: OccurrenceKey

  beforeAll(async () => {
    ;[firstOccurrence, secondOccurrence] = await listOccurrences(2)
  })

  beforeEach(async () => {
    // Options cascade from the request; the user FK does not.
    await db.orm.public.EnrollmentRequest.where({ userId: USER_ID }).deleteAll()
    await db.orm.public.User.where({ id: USER_ID }).deleteAll()
    await createTestUsers([{ id: USER_ID, name: 'Enrollment Request Test' }])
  })

  afterAll(async () => {
    await db.orm.public.EnrollmentRequest.where({ userId: USER_ID }).deleteAll()
    await deleteTestUsers([USER_ID])
  })

  const option = (occurrence: OccurrenceKey, enrolling = true) => ({
    occurrenceId: occurrence.id,
    occurrenceYear: occurrence.year,
    enrolling,
  })

  it('creates a request and hydrates its options from the catalog', async () => {
    const outcome = await requests.create({
      userId: USER_ID,
      options: [option(secondOccurrence, true), option(firstOccurrence, false)],
    })

    expect(outcome.kind).toBe('created')
    if (outcome.kind !== 'created') return

    const { request } = outcome
    expect(request).toMatchObject({
      userId: USER_ID,
      status: 'PENDING',
      adminState: 'UNTREATED',
    })
    expect(request.createdAt).toBeInstanceOf(Date)
    expect(request.updatedAt).toBeInstanceOf(Date)

    // The repository orders options by occurrence id, not by input order.
    expect(request.options.map((entry) => [entry.occurrence.id, entry.occurrence.year, entry.enrolling])).toEqual([
      [firstOccurrence.id, firstOccurrence.year, false],
      [secondOccurrence.id, secondOccurrence.year, true],
    ])
    expect(request.options[0]?.occurrence).toEqual(
      expect.objectContaining({
        semester: expect.any(Number),
      }),
    )
    expect(request.options[0]?.occurrence.courseUnit).toEqual(
      expect.objectContaining({
        id: expect.any(Number),
        acronym: expect.any(String),
        name: expect.any(String),
      }),
    )

    expect(await requests.findById(request.id)).toEqual(request)
  })

  it('returns null for an unknown request id', async () => {
    expect(await requests.findById('00000000-0000-4000-8000-000000000000')).toBeNull()
  })

  it('lists a student requests newest first', async () => {
    const first = await requests.create({ userId: USER_ID, options: [option(firstOccurrence)] })
    const second = await requests.create({ userId: USER_ID, options: [option(secondOccurrence)] })
    if (first.kind !== 'created' || second.kind !== 'created') throw new Error('both creates should succeed')

    // `createdAt` has second-level collisions in a fast test, so set the order
    // explicitly instead of relying on wall-clock timing.
    await db.orm.public.EnrollmentRequest.where({ id: first.request.id }).update({
      createdAt: Temporal.Instant.from('2026-01-01T00:00:00Z'),
    })
    await db.orm.public.EnrollmentRequest.where({ id: second.request.id }).update({
      createdAt: Temporal.Instant.from('2026-02-01T00:00:00Z'),
    })

    const listed = await requests.findByUserId(USER_ID)

    expect(listed.map((request) => request.id)).toEqual([second.request.id, first.request.id])
  })

  it('rejects an option that an active request already covers', async () => {
    const first = await requests.create({ userId: USER_ID, options: [option(firstOccurrence)] })
    expect(first.kind).toBe('created')

    const second = await requests.create({
      userId: USER_ID,
      options: [option(secondOccurrence), option(firstOccurrence)],
    })

    expect(second).toEqual({
      kind: 'duplicate',
      occurrenceId: firstOccurrence.id,
      occurrenceYear: firstOccurrence.year,
    })
    expect(await requests.findByUserId(USER_ID)).toHaveLength(1)
  })

  it('unblocks resubmission once the previous request is withdrawn', async () => {
    const first = await requests.create({ userId: USER_ID, options: [option(firstOccurrence)] })
    if (first.kind !== 'created') throw new Error('the first create should succeed')

    expect(await requests.withdraw(first.request.id)).toBe('withdrawn')

    const second = await requests.create({ userId: USER_ID, options: [option(firstOccurrence)] })
    expect(second.kind).toBe('created')

    const statuses = (await requests.findByUserId(USER_ID)).map((request) => request.status)
    expect(statuses.sort()).toEqual(['CANCELLED', 'PENDING'])
  })

  it('only withdraws a pending request once', async () => {
    const outcome = await requests.create({ userId: USER_ID, options: [option(firstOccurrence)] })
    if (outcome.kind !== 'created') throw new Error('the create should succeed')

    expect(await requests.withdraw(outcome.request.id)).toBe('withdrawn')
    expect(await requests.withdraw(outcome.request.id)).toBe('not-pending')
    expect(await requests.findById(outcome.request.id)).toMatchObject({ status: 'CANCELLED' })
  })

  it('withdraws a pending request after one option was cancelled', async () => {
    const outcome = await requests.create({
      userId: USER_ID,
      options: [option(firstOccurrence), option(secondOccurrence)],
    })
    if (outcome.kind !== 'created') throw new Error('the create should succeed')

    const cancelled = await requests.cancelOption(outcome.request.id, {
      occurrenceId: firstOccurrence.id,
      occurrenceYear: firstOccurrence.year,
    })
    expect(cancelled.kind).toBe('cancelled')

    expect(await requests.withdraw(outcome.request.id)).toBe('withdrawn')
    const withdrawn = await requests.findById(outcome.request.id)
    expect(withdrawn).toMatchObject({ status: 'CANCELLED' })
    expect(withdrawn?.options.map((entry) => entry.adminState)).toEqual(['CANCELLED', 'CANCELLED'])
  })

  it('frees only the cancelled option of a pending request for resubmission', async () => {
    const first = await requests.create({
      userId: USER_ID,
      options: [option(firstOccurrence), option(secondOccurrence)],
    })
    if (first.kind !== 'created') throw new Error('the first create should succeed')

    const cancelled = await requests.cancelOption(first.request.id, {
      occurrenceId: firstOccurrence.id,
      occurrenceYear: firstOccurrence.year,
    })
    expect(cancelled.kind).toBe('cancelled')

    const reused = await requests.create({ userId: USER_ID, options: [option(firstOccurrence)] })
    expect(reused.kind).toBe('created')

    const blocked = await requests.create({ userId: USER_ID, options: [option(secondOccurrence)] })
    expect(blocked).toEqual({
      kind: 'duplicate',
      occurrenceId: secondOccurrence.id,
      occurrenceYear: secondOccurrence.year,
    })
  })

  it('ignores a legacy accepted request whose option is still untreated', async () => {
    const legacy = await db.orm.public.EnrollmentRequest.create({
      userId: USER_ID,
      status: 'ACCEPTED',
      adminState: 'TREATED',
      createdAt: Temporal.Now.instant(),
    })
    await db.orm.public.EnrollmentRequestOption.createAll([
      {
        requestId: legacy.id,
        occurrenceId: firstOccurrence.id,
        occurrenceYear: firstOccurrence.year,
        enrolling: true,
      },
    ])

    const outcome = await requests.create({ userId: USER_ID, options: [option(firstOccurrence)] })
    expect(outcome.kind).toBe('created')
    expect(await requests.withdraw(legacy.id)).toBe('not-pending')
  })

  it('does not reopen or block resubmission on a legacy rejected request', async () => {
    const legacy = await db.orm.public.EnrollmentRequest.create({
      userId: USER_ID,
      status: 'PENDING',
      adminState: 'REJECTED',
      createdAt: Temporal.Now.instant(),
    })
    await db.orm.public.EnrollmentRequestOption.createAll([
      {
        requestId: legacy.id,
        occurrenceId: firstOccurrence.id,
        occurrenceYear: firstOccurrence.year,
        enrolling: true,
      },
    ])

    expect(await requests.withdraw(legacy.id)).toBe('not-pending')
    expect(
      await requests.cancelOption(legacy.id, {
        occurrenceId: firstOccurrence.id,
        occurrenceYear: firstOccurrence.year,
      }),
    ).toEqual({ kind: 'not-pending' })

    const outcome = await requests.create({ userId: USER_ID, options: [option(firstOccurrence)] })
    expect(outcome.kind).toBe('created')
  })

  it('lets only one of two concurrent submissions create an active request', async () => {
    const outcomes = await Promise.all([
      requests.create({ userId: USER_ID, options: [option(firstOccurrence)] }),
      requests.create({ userId: USER_ID, options: [option(firstOccurrence)] }),
    ])

    expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual(['created', 'duplicate'])

    const active = (await requests.findByUserId(USER_ID)).filter((request) => request.status !== 'CANCELLED')
    expect(active).toHaveLength(1)
  })

  it('fails instead of writing when the student row does not exist', async () => {
    // Captured explicitly instead of `.rejects.toThrow`: Bun types that matcher
    // as returning `void`, so `await` on it trips the editor's TS80007 hint.
    const error = await requests
      .create({ userId: UNKNOWN_USER_ID, options: [option(firstOccurrence)] })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain(UNKNOWN_USER_ID)
  })
})
