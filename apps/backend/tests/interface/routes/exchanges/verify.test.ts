import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import { createExchangeVerificationToken } from '@/application/use-cases/exchange/verify-exchange'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'

import { TEST_USER } from '../support/auth-test-utils'
import {
  CLAIMER,
  FROM_CLASS_ID,
  FROM_CLASS_NAME,
  TO_CLASS_ID,
  createExchangesApp,
} from '../support/exchange-test-utils'

const expiresAt = new Date('2100-01-01T00:00:00.000Z')
const { token, hash } = createExchangeVerificationToken(CLAIMER.id, expiresAt)
const path = '/v1/exchanges/verify'

describe('exchange verification routes', () => {
  it('accepts a link without a session and uses the recipient encoded in the token', async () => {
    const credentials: Parameters<ExchangeRepository['verifyCycleParticipant']>[0][] = []
    const { post } = createExchangesApp({
      async verifyCycleParticipant(credential) {
        credentials.push(credential)
        return { kind: 'verified' }
      },
    })

    const response = await post(path, { authenticated: false, body: { token } })
    expect(response).toMatchObject({
      status: 200,
      body: { verified: true },
    })
    expect(response.headers.get('cache-control')).toBe('no-store')
    const expectedDigest = createHash('sha256').update(token).digest('hex')
    expect(hash).toBe(expectedDigest)
    expect(credentials).toEqual([{ hash: expectedDigest, userId: CLAIMER.id, expiresAt: expiresAt.getTime() }])
  })

  it('returns verification-token-not-found for a malformed token', async () => {
    const { post } = createExchangesApp()

    expect(await post(path, { authenticated: false, body: { token: 'malformed' } })).toMatchObject({
      status: 404,
      body: { code: 'verification-token-not-found' },
    })
  })

  it.each([undefined, {}, { token: 123 }])('returns validation-error for an invalid body (%p)', async (body) => {
    const { post } = createExchangesApp()

    expect(await post(path, { authenticated: false, body })).toMatchObject({
      status: 422,
      body: { code: 'validation-error' },
    })
  })

  const errors = [
    ['token-not-found', 404, 'verification-token-not-found'],
    ['token-used', 409, 'verification-token-used'],
    ['cycle-unavailable', 409, 'verification-cycle-unavailable'],
  ] as const

  it.each(errors)('maps %s to HTTP %i with code %s', async (kind, status, code) => {
    const { post } = createExchangesApp({ verifyCycleParticipant: async () => ({ kind }) })

    expect(await post(path, { body: { token } })).toMatchObject({ status, body: { code } })
  })

  const verificationTarget = {
    kind: 'ok' as const,
    cycleId: 'cycle-offer-1',
    items: [
      {
        userId: TEST_USER.id,
        occurrenceId: 587177,
        occurrenceYear: 2025,
        fromClassId: FROM_CLASS_ID,
        toClassId: TO_CLASS_ID,
      },
      {
        userId: CLAIMER.id,
        occurrenceId: 587177,
        occurrenceYear: 2025,
        fromClassId: TO_CLASS_ID,
        toClassId: FROM_CLASS_ID,
      },
    ],
  }

  it('rejects confirmation when the recipient no longer holds their class in Sigarra without exchange writes', async () => {
    let writes = 0
    const { post } = createExchangesApp({
      resolveVerificationTarget: async () => verificationTarget,
      verifyCycleParticipant: async () => {
        writes++
        return { kind: 'verified' }
      },
      scheduleSync: {
        fetchEnrollments: async (userId) =>
          userId === TEST_USER.id ? [{ occurrenceId: 587177, occurrenceYear: 2025, className: FROM_CLASS_NAME }] : [],
      },
    })

    const { status, body } = await post(path, { authenticated: false, body: { token } })

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'exchange-enrollment-stale' })
    expect(writes).toBe(0)
  })

  it('rejects confirmation when Sigarra is unavailable without exchange writes', async () => {
    let writes = 0
    const { post } = createExchangesApp({
      resolveVerificationTarget: async () => verificationTarget,
      verifyCycleParticipant: async () => {
        writes++
        return { kind: 'verified' }
      },
      scheduleSync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
    })

    const { status, body } = await post(path, { authenticated: false, body: { token } })

    expect(status).toBe(503)
    expect(body).toMatchObject({ code: 'sigarra-unavailable' })
    expect(writes).toBe(0)
  })

  it('rejects confirmation when a fresh Sigarra class is missing from the catalog without exchange writes', async () => {
    let writes = 0
    const { post } = createExchangesApp({
      resolveVerificationTarget: async () => verificationTarget,
      verifyCycleParticipant: async () => {
        writes++
        return { kind: 'verified' }
      },
      scheduleSync: {
        fetchEnrollments: async () => [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
      },
    })

    const { status, body } = await post(path, { authenticated: false, body: { token } })

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'schedule-classes-not-found' })
    expect(writes).toBe(0)
  })

  it('names the exchange behind an expired link so it can be revalidated', async () => {
    const { post } = createExchangesApp({
      verifyCycleParticipant: async () => ({ kind: 'token-expired', exchangeId: 'offer-1', cycleId: 'cycle-offer-1' }),
    })

    const response = await post(path, { authenticated: false, body: { token } })
    expect(response.status).toBe(410)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.body).toEqual({
      error: 'The exchange verification token has expired',
      code: 'verification-token-expired',
      exchangeId: 'offer-1',
      cycleId: 'cycle-offer-1',
    })
  })
})
