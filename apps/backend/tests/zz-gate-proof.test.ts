import { describe, expect, it } from 'bun:test'

// Intentionally failing. This file exists only to prove that a red backend
// suite blocks merges on develop/beta after the #1057 branch protection change.
// It must be removed before this PR is merged or closed.
describe('CI gate proof (#1057)', () => {
  it('fails on purpose', () => {
    expect(1).toBe(2)
  })
})
