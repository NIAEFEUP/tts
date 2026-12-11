import { describe, expect, it } from 'bun:test'

import { createExchangeVerificationToken } from '@/application/use-cases/exchange/verify-exchange'
import type { ExchangeRepository, VerifyExchangeOutcome } from '@/domain/ports/exchange.repository'

import { CLAIMER, createExchangesApp } from '../support/exchange-test-utils'

const expiresAt = new Date('2100-01-01T00:00:00.000Z')
const { token, hash } = createExchangeVerificationToken(CLAIMER.id, expiresAt)

describe('exchange verification routes', () => {
  it('accepts a link without a session and uses the recipient encoded in the token', async () => {
    const credentials: Parameters<ExchangeRepository['verifyCycleParticipant']>[0][] = []
    const { post } = createExchangesApp({
      async verifyCycleParticipant(credential) {
        credentials.push(credential)
        return { kind: 'verified' }
      },
    })

    expect(await post(`/v1/exchanges/verify/${token}`, { authenticated: false })).toMatchObject({
      status: 200,
      body: { verified: true },
    })
    expect(credentials).toEqual([{ hash, userId: CLAIMER.id, expiresAt: expiresAt.getTime() }])
  })

  it('returns verification-token-not-found for a malformed token', async () => {
    const { post } = createExchangesApp()

    expect(await post('/v1/exchanges/verify/malformed', { authenticated: false })).toMatchObject({
      status: 404,
      body: { code: 'verification-token-not-found' },
    })
  })

  const errors = [
    ['token-not-found', 404, 'verification-token-not-found'],
    ['token-expired', 410, 'verification-token-expired'],
    ['token-used', 409, 'verification-token-used'],
    ['cycle-unavailable', 409, 'verification-cycle-unavailable'],
  ] as const satisfies readonly [VerifyExchangeOutcome['kind'], number, string][]

  it.each(errors)('maps %s to HTTP %i with code %s', async (kind, status, code) => {
    const { post } = createExchangesApp({ verifyCycleParticipant: async () => ({ kind }) })

    expect(await post(`/v1/exchanges/verify/${token}`)).toMatchObject({ status, body: { code } })
  })
})
