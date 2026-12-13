import { describe, expect, it } from 'bun:test'

import { normalisePrefix } from '@/core/config/auth'

describe('normalisePrefix', () => {
  it('normalises a mount prefix to empty or one leading slash without a trailing slash', () => {
    expect(normalisePrefix('')).toBe('')
    expect(normalisePrefix('/')).toBe('')
    expect(normalisePrefix('/api')).toBe('/api')
    expect(normalisePrefix('api')).toBe('/api')
    expect(normalisePrefix('/api/')).toBe('/api')
    expect(normalisePrefix('  api/  ')).toBe('/api')
  })
})
