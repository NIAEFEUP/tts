import { createHash } from 'node:crypto'

import { randomToken } from '@/core/utils/crypto'
import type {
  ExchangeRepository,
  ExchangeVerificationCredential,
  VerifyExchangeOutcome,
} from '@/domain/ports/exchange.repository'

import type { EnrollmentFreshnessFailure, VerifyFreshEnrollments } from './enrollment-freshness'

const TOKEN_SECRET_BYTES = 32
const TOKEN_SECRET_LENGTH = Math.ceil((TOKEN_SECRET_BYTES * 8) / 6)
const tokenPattern = new RegExp(`^[A-Za-z0-9_-]{${TOKEN_SECRET_LENGTH}}\\.([A-Za-z0-9_-]{1,256})\\.([0-9]{1,15})$`)
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * The issuer stores the digest on the recipient's participant row before delivery.
 * Hashing the entire token binds its recipient and deadline to the random secret.
 */
export function createExchangeVerificationToken(userId: string, expiresAt: Date) {
  const recipient = Buffer.from(userId, 'utf8').toString('base64url')
  const token = `${randomToken(TOKEN_SECRET_BYTES)}.${recipient}.${expiresAt.getTime()}`
  return { token, hash: hashToken(token) }
}

export type VerifyExchangeResult = VerifyExchangeOutcome | EnrollmentFreshnessFailure

export function createVerifyExchange({
  exchanges,
  verifyFreshEnrollments,
}: {
  exchanges: ExchangeRepository
  verifyFreshEnrollments: VerifyFreshEnrollments
}) {
  return async function verifyExchange(token: string): Promise<VerifyExchangeResult> {
    const match = tokenPattern.exec(token)
    if (!match) return { kind: 'token-not-found' }

    const credential: ExchangeVerificationCredential = {
      hash: hashToken(token),
      userId: Buffer.from(match[1], 'base64url').toString('utf8'),
      expiresAt: Number(match[2]),
    }

    const target = await exchanges.resolveVerificationTarget(credential)
    if (target.kind !== 'ok') return target

    const fresh = await verifyFreshEnrollments(
      target.items.map((item) => ({ userId: item.userId, classIds: [item.fromClassId] })),
    )
    if (fresh.kind !== 'ok') return fresh

    return exchanges.verifyCycleParticipant(credential)
  }
}
