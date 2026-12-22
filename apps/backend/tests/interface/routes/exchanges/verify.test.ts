import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import { createExchangeVerificationToken } from '@/application/use-cases/exchange/verify-exchange'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'

import { CLAIMER, createExchangesApp } from '../support/exchange-test-utils'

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
