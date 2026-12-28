import { describe, expect, it } from 'bun:test'

import { TEST_USER } from '../support/auth-test-utils'
import { UNAUTHORIZED_BODY, VALIDATION_ERROR_BODY, registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  CLOSED_PERIODS,
  OTHER_USER_ID,
  createEnrollmentRequestsApp,
  makeRequest,
  occurrenceOption,
} from '../support/enrollment-request-test-utils'
import type { RouteMethod } from '../support/enrollment-request-test-utils'

const LIST_PATH = '/v1/enrollment-requests'
const detailPath = (id: string) => `${LIST_PATH}/${id}`
const optionPath = (id: string, occurrenceId: number, occurrenceYear: number) =>
  `${detailPath(id)}/options/${occurrenceId}/${occurrenceYear}`

const postBody = (options: Array<{ occurrenceId: number; occurrenceYear: number; enrolling: boolean }>) => ({
  options,
})

const AUTH_REQUESTS: Array<{ method: RouteMethod; path: string; body?: unknown }> = [
  { method: 'GET', path: LIST_PATH },
  {
    method: 'POST',
    path: LIST_PATH,
    body: postBody([{ occurrenceId: 587177, occurrenceYear: 2025, enrolling: true }]),
  },
  { method: 'GET', path: detailPath('req-mine') },
  { method: 'DELETE', path: detailPath('req-mine') },
  { method: 'DELETE', path: optionPath('req-mine', 587177, 2025) },
]

const errorCode = (body: unknown) => (body as { code: string }).code

const { app } = createEnrollmentRequestsApp()

describe('enrollment requests routes', () => {
  registerCatalogAuthGuard(app, AUTH_REQUESTS)

  it('rejects an anonymous POST before validating its body', async () => {
    const { request } = createEnrollmentRequestsApp()

    for (const body of [{ options: [] }, undefined]) {
      const { status, body: responseBody } = await request('POST', LIST_PATH, { cookie: null, body })

      expect(status).toBe(401)
      expect(responseBody).toEqual(UNAUTHORIZED_BODY)
    }
  })

  it('lists only my requests, newest first', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status, body } = await request('GET', LIST_PATH)

    expect(status).toBe(200)

    const rows = body as Array<{
      id: string
      status: string
      adminState: string
      createdAt: string
      options: unknown[]
    }>

    expect(rows.map((row) => row.id)).toEqual(['req-mine', 'req-cancelled'])
    expect(rows[0]).toMatchObject({
      status: 'PENDING',
      adminState: 'UNTREATED',
      options: [
        {
          occurrence: {
            id: 587177,
            year: 2025,
            semester: 1,
            courseUnit: { id: 42, acronym: 'BD', name: 'Bases de Dados' },
          },
          enrolling: true,
        },
      ],
    })
    expect(rows[0].createdAt).toBe('2026-02-02T10:00:00.000Z')
  })

  it('returns an empty list when I have no requests', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [] })
    const { status, body } = await request('GET', LIST_PATH)

    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('creates a request mixing enroll and drop options', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [] })
    const options = [
      { occurrenceId: 587177, occurrenceYear: 2025, enrolling: true },
      { occurrenceId: 587178, occurrenceYear: 2024, enrolling: false },
    ]

    const { status, contentType, body } = await request('POST', LIST_PATH, { body: postBody(options) })

    expect(status).toBe(201)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({
      id: expect.stringMatching(/^req-created-/),
      status: 'PENDING',
      adminState: 'UNTREATED',
      // The student sees how each option was decided, so a mixed request is
      // explicit instead of looking like a generic PENDING.
      options: [occurrenceOption(587177, 2025, true), occurrenceOption(587178, 2024, false)],
    })

    const created = body as { id: string }
    const { body: listed } = await request('GET', LIST_PATH)
    const rows = listed as Array<{ id: string }>

    expect(rows.map((row) => row.id)).toEqual([created.id])
  })

  it('rejects an empty options array with a 422 validation-error', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [] })
    const { status, body } = await request('POST', LIST_PATH, { body: { options: [] } })

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('rejects more than 20 options', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [] })
    const options = Array.from({ length: 21 }, () => ({
      occurrenceId: 587177,
      occurrenceYear: 2025,
      enrolling: true,
    }))

    const { status, body } = await request('POST', LIST_PATH, { body: postBody(options) })

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('rejects an occurrence id outside the PostgreSQL integer range', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [] })
    const { status, body } = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 2147483648, occurrenceYear: 2025, enrolling: true }]),
    })

    expect(status).toBe(422)
    expect(body).toEqual(VALIDATION_ERROR_BODY)
  })

  it('rejects the same occurrence twice in one payload', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [] })
    const options = [
      { occurrenceId: 587177, occurrenceYear: 2025, enrolling: true },
      { occurrenceId: 587177, occurrenceYear: 2025, enrolling: false },
    ]

    const { status, body } = await request('POST', LIST_PATH, { body: postBody(options) })

    expect(status).toBe(400)
    expect(errorCode(body)).toBe('duplicate-enrollment-option')
  })

  it('rejects a duplicate of an active request', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status, body } = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 587177, occurrenceYear: 2025, enrolling: false }]),
    })

    expect(status).toBe(400)
    expect(errorCode(body)).toBe('duplicate-enrollment-request')
  })

  it('rejects a request for an occurrence whose exchange period is closed', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [], exchangePeriods: CLOSED_PERIODS })
    const { status, body } = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 587177, occurrenceYear: 2025, enrolling: true }]),
    })

    expect(status).toBe(400)
    expect(errorCode(body)).toBe('exchange-period-closed')
  })

  it('rejects an enroll request for an occurrence I am already enrolled in', async () => {
    const { request } = createEnrollmentRequestsApp({
      requests: [],
      enrolledOccurrences: [{ userId: TEST_USER.id, occurrenceId: 587177, occurrenceYear: 2025 }],
    })
    const { status, body } = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 587177, occurrenceYear: 2025, enrolling: true }]),
    })

    expect(status).toBe(400)
    expect(errorCode(body)).toBe('already-enrolled')
  })

  it('does not block an enroll request when only another student is enrolled', async () => {
    const { request } = createEnrollmentRequestsApp({
      requests: [],
      enrolledOccurrences: [{ userId: OTHER_USER_ID, occurrenceId: 587177, occurrenceYear: 2025 }],
    })
    const { status } = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 587177, occurrenceYear: 2025, enrolling: true }]),
    })

    expect(status).toBe(201)
  })

  it('rejects an option that references an unknown occurrence', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [] })
    const { status, body } = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 999999, occurrenceYear: 2025, enrolling: true }]),
    })

    expect(status).toBe(404)
    expect(errorCode(body)).toBe('occurrence-not-found')
  })

  it('allows resubmitting an occurrence after the previous request was cancelled', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status } = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 587178, occurrenceYear: 2024, enrolling: false }]),
    })

    expect(status).toBe(201)
  })

  it('allows a drop request for an occurrence I am not enrolled in', async () => {
    const { request } = createEnrollmentRequestsApp({ requests: [] })
    const { status } = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 587179, occurrenceYear: 2025, enrolling: false }]),
    })

    expect(status).toBe(201)
  })

  it('returns one of my requests by id', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status, body } = await request('GET', detailPath('req-mine'))

    expect(status).toBe(200)
    expect(body).toMatchObject({
      id: 'req-mine',
      status: 'PENDING',
      options: [{ occurrence: occurrenceOption(587177, 2025, true).occurrence, enrolling: true }],
    })
  })

  it('forbids reading another student request', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status, body } = await request('GET', detailPath('req-other'))

    expect(status).toBe(403)
    expect(errorCode(body)).toBe('forbidden')
  })

  it('answers 404 for an unknown request id', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status, body } = await request('GET', detailPath('req-missing'))

    expect(status).toBe(404)
    expect(errorCode(body)).toBe('enrollment-request-not-found')
  })

  it('withdraws a pending request without deleting it', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status, body } = await request('DELETE', detailPath('req-mine'))

    expect(status).toBe(204)
    expect(body).toBeNull()

    const { status: detailStatus, body: detailBody } = await request('GET', detailPath('req-mine'))
    expect(detailStatus).toBe(200)
    expect(detailBody).toMatchObject({ id: 'req-mine', status: 'CANCELLED' })
    expect((detailBody as { options: Array<{ adminState: string }> }).options).toEqual([
      expect.objectContaining({ adminState: 'CANCELLED' }),
    ])
  })

  it('withdraws a pending request that already had one option cancelled', async () => {
    const pending = makeRequest({
      id: 'req-partial-cancel',
      userId: TEST_USER.id,
      options: [occurrenceOption(587177, 2025, true, 'CANCELLED'), occurrenceOption(587178, 2024, false)],
    })
    const { request } = createEnrollmentRequestsApp({ requests: [pending] })

    const { status } = await request('DELETE', detailPath('req-partial-cancel'))

    expect(status).toBe(204)

    const detail = await request('GET', detailPath('req-partial-cancel'))
    expect(detail.body).toMatchObject({ id: 'req-partial-cancel', status: 'CANCELLED' })
    expect((detail.body as { options: Array<{ adminState: string }> }).options).toEqual([
      expect.objectContaining({ adminState: 'CANCELLED' }),
      expect.objectContaining({ adminState: 'CANCELLED' }),
    ])
  })

  it('answers 409 when withdrawing a request that is no longer pending', async () => {
    const { request } = createEnrollmentRequestsApp()

    const first = await request('DELETE', detailPath('req-mine'))
    expect(first.status).toBe(204)

    const second = await request('DELETE', detailPath('req-mine'))
    expect(second.status).toBe(409)
    expect(errorCode(second.body)).toBe('enrollment-request-not-pending')
  })

  it('forbids withdrawing another student request', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status, body } = await request('DELETE', detailPath('req-other'))

    expect(status).toBe(403)
    expect(errorCode(body)).toBe('forbidden')
  })

  it('answers 404 when withdrawing an unknown request', async () => {
    const { request } = createEnrollmentRequestsApp()
    const { status, body } = await request('DELETE', detailPath('req-missing'))

    expect(status).toBe(404)
    expect(errorCode(body)).toBe('enrollment-request-not-found')
  })

  it('forbids an accepted request from being withdrawn', async () => {
    const accepted = makeRequest({
      id: 'req-accepted',
      userId: TEST_USER.id,
      status: 'ACCEPTED',
      options: [occurrenceOption(587177, 2025, true, 'TREATED')],
    })
    const { request } = createEnrollmentRequestsApp({ requests: [accepted] })
    const { status, body } = await request('DELETE', detailPath('req-accepted'))

    expect(status).toBe(409)
    expect(errorCode(body)).toBe('enrollment-request-not-pending')
  })

  it('cancels one waiting option and keeps the request pending while another waits', async () => {
    const pending = makeRequest({
      id: 'req-two',
      userId: TEST_USER.id,
      options: [occurrenceOption(587177, 2025, true), occurrenceOption(587178, 2024, false)],
    })
    const { request } = createEnrollmentRequestsApp({ requests: [pending] })

    const { status, body } = await request('DELETE', optionPath('req-two', 587178, 2024))

    expect(status).toBe(200)
    expect(body).toMatchObject({ id: 'req-two', status: 'PENDING', adminState: 'UNTREATED' })
    expect((body as { options: Array<{ occurrence: { id: number }; adminState: string }> }).options).toEqual([
      expect.objectContaining({ occurrence: expect.objectContaining({ id: 587177 }), adminState: 'UNTREATED' }),
      expect.objectContaining({ occurrence: expect.objectContaining({ id: 587178 }), adminState: 'CANCELLED' }),
    ])
  })

  it('closes the request as CANCELLED when its last waiting option is cancelled', async () => {
    const pending = makeRequest({
      id: 'req-last',
      userId: TEST_USER.id,
      options: [occurrenceOption(587177, 2025, true)],
    })
    const { request } = createEnrollmentRequestsApp({ requests: [pending] })

    const { status, body } = await request('DELETE', optionPath('req-last', 587177, 2025))

    expect(status).toBe(200)
    expect(body).toMatchObject({ id: 'req-last', status: 'CANCELLED', adminState: 'UNTREATED' })
    expect((body as { options: Array<{ adminState: string }> }).options).toEqual([
      expect.objectContaining({ adminState: 'CANCELLED' }),
    ])
  })

  it('answers not-pending when cancelling an option of a final request', async () => {
    const accepted = makeRequest({
      id: 'req-final',
      userId: TEST_USER.id,
      status: 'ACCEPTED',
      adminState: 'TREATED',
      options: [occurrenceOption(587177, 2025, true, 'TREATED')],
    })
    const { request } = createEnrollmentRequestsApp({ requests: [accepted] })

    const { status, body } = await request('DELETE', optionPath('req-final', 587177, 2025))

    expect(status).toBe(409)
    expect(errorCode(body)).toBe('enrollment-request-not-pending')
  })

  it('refuses to cancel an option an admin already decided', async () => {
    const decided = makeRequest({
      id: 'req-decided-option',
      userId: TEST_USER.id,
      options: [occurrenceOption(587177, 2025, true, 'TREATED'), occurrenceOption(587178, 2024, false)],
    })
    const { request } = createEnrollmentRequestsApp({ requests: [decided] })

    const { status, body } = await request('DELETE', optionPath('req-decided-option', 587177, 2025))

    expect(status).toBe(409)
    expect(errorCode(body)).toBe('enrollment-option-already-decided')

    // The waiting option is still cancellable on its own.
    const waiting = await request('DELETE', optionPath('req-decided-option', 587178, 2024))
    expect(waiting.status).toBe(200)
  })

  it('refuses to withdraw the whole request once an option was decided', async () => {
    const decided = makeRequest({
      id: 'req-partial',
      userId: TEST_USER.id,
      adminState: 'PARTIALLY_TREATED',
      options: [occurrenceOption(587177, 2025, true, 'TREATED'), occurrenceOption(587178, 2024, false)],
    })
    const { request } = createEnrollmentRequestsApp({ requests: [decided] })

    const { status, body } = await request('DELETE', detailPath('req-partial'))

    expect(status).toBe(409)
    expect(errorCode(body)).toBe('enrollment-request-partially-decided')

    // The request was not cancelled by the refused withdrawal.
    const detail = await request('GET', detailPath('req-partial'))
    expect(detail.body).toMatchObject({ status: 'PENDING' })
  })

  it('answers 404 for an option that is not in the request', async () => {
    const { request } = createEnrollmentRequestsApp()

    const { status, body } = await request('DELETE', optionPath('req-mine', 587179, 2025))

    expect(status).toBe(404)
    expect(errorCode(body)).toBe('enrollment-option-not-found')
  })

  it('frees the occurrence for a new request after the option is cancelled', async () => {
    const pending = makeRequest({
      id: 'req-free',
      userId: TEST_USER.id,
      options: [occurrenceOption(587177, 2025, true), occurrenceOption(587178, 2024, false)],
    })
    const { request } = createEnrollmentRequestsApp({ requests: [pending] })

    const cancelled = await request('DELETE', optionPath('req-free', 587178, 2024))
    expect(cancelled.status).toBe(200)

    const created = await request('POST', LIST_PATH, {
      body: postBody([{ occurrenceId: 587178, occurrenceYear: 2024, enrolling: true }]),
    })
    expect(created.status).toBe(201)
  })
})
