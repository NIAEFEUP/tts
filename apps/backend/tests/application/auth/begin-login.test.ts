import { describe, expect, it } from 'bun:test'

import { resolveReturnTo } from '@/application/use-cases/auth/begin-login'

// The login round-trip stores this value in a cookie and uses it as the final
// redirect, so it must never leave the configured frontend origin.
const FRONTEND = 'http://localhost:3100'
const FALLBACK = 'http://localhost:3100/'

describe('resolveReturnTo', () => {
  it('falls back to the frontend root when no target is given', () => {
    expect(resolveReturnTo(undefined, FRONTEND)).toBe(FALLBACK)
    expect(resolveReturnTo('', FRONTEND)).toBe(FALLBACK)
  })

  it('resolves a leading-slash target against the frontend origin', () => {
    expect(resolveReturnTo('/planner', FRONTEND)).toBe('http://localhost:3100/planner')
    expect(resolveReturnTo('/planner?tab=1', FRONTEND)).toBe('http://localhost:3100/planner?tab=1')
  })

  it('keeps a same-origin absolute target', () => {
    expect(resolveReturnTo('http://localhost:3100/planner', FRONTEND)).toBe('http://localhost:3100/planner')
  })

  it('rejects cross-origin, protocol-relative and malformed targets', () => {
    for (const target of [
      'https://evil.example/phish',
      '//evil.example/phish',
      'https://localhost:3100/planner', // different scheme
      'http://localhost:3101/planner', // different port
      'http://[::1', // malformed
      'not-a-url',
    ]) {
      expect(resolveReturnTo(target, FRONTEND)).toBe(FALLBACK)
    }
  })
})
