import { describe, expect, it } from 'bun:test'

import { edenErrorMessage } from '../src/api/errors'

const FALLBACK = 'Erro ao remover período.'
const edenError = (code: string) => ({ status: 400, value: { error: 'English backend text', code } })

describe('edenErrorMessage', () => {
  it('uses the shared copy for a mapped code', () => {
    expect(edenErrorMessage(edenError('exchange-period-not-found'), FALLBACK)).toBe(
      'Este período de troca já não existe.',
    )
  })

  it('prefers the caller override', () => {
    expect(edenErrorMessage(edenError('forbidden'), FALLBACK, { forbidden: 'Outro texto.' })).toBe('Outro texto.')
  })

  it('regression #1098: has its own copy for the generic codes', () => {
    for (const code of ['unauthorized', 'forbidden', 'validation-error', 'internal-error']) {
      const message = edenErrorMessage(edenError(code), FALLBACK)

      expect(message).not.toBe('English backend text')
      expect(message).not.toBe(FALLBACK)
    }
  })

  it('regression #1098: falls back to the caller copy for an unmapped code', () => {
    expect(edenErrorMessage(edenError('some-new-code'), FALLBACK)).toBe(FALLBACK)
  })

  it('falls back when the error has no API body', () => {
    expect(edenErrorMessage(new Error('Failed to fetch'), FALLBACK)).toBe(FALLBACK)
  })
})
