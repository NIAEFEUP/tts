import { describe, expect, it } from 'bun:test'

import { canValidateAdminCycle, hasDecidableAdminCycle } from '../src/utils/admin/exchanges'

type DecidableCycle = Parameters<typeof hasDecidableAdminCycle>[0]

const cycle = (cycleStatus: DecidableCycle['cycleStatus'], adminState: DecidableCycle['adminState']) =>
  ({ cycleStatus, adminState }) as DecidableCycle

describe('admin exchange lifecycle predicates', () => {
  const nonFinalStates = ['UNTREATED', 'AWAITING_INFORMATION'] as const
  const finalStates = ['TREATED', 'REJECTED'] as const

  it('allows decisions on live cycles with a non-final admin state', () => {
    for (const cycleStatus of ['PENDING', 'ACCEPTED'] as const) {
      for (const adminState of nonFinalStates) {
        expect(hasDecidableAdminCycle(cycle(cycleStatus, adminState))).toBe(true)
      }
    }
  })

  it('blocks decisions on final, cancelled, null-cycle and null-state rows', () => {
    for (const adminState of finalStates) {
      expect(hasDecidableAdminCycle(cycle('PENDING', adminState))).toBe(false)
      expect(hasDecidableAdminCycle(cycle('ACCEPTED', adminState))).toBe(false)
    }
    for (const adminState of [...nonFinalStates, ...finalStates, null] as const) {
      expect(hasDecidableAdminCycle(cycle('CANCELLED', adminState))).toBe(false)
      expect(hasDecidableAdminCycle(cycle(null, adminState))).toBe(false)
    }
  })

  it('only allows validation on pending cycles with a non-final admin state', () => {
    for (const adminState of nonFinalStates) {
      expect(canValidateAdminCycle(cycle('PENDING', adminState))).toBe(true)
    }
    expect(canValidateAdminCycle(cycle('ACCEPTED', 'UNTREATED'))).toBe(false)
    expect(canValidateAdminCycle(cycle('ACCEPTED', 'AWAITING_INFORMATION'))).toBe(false)
    for (const adminState of finalStates) {
      expect(canValidateAdminCycle(cycle('PENDING', adminState))).toBe(false)
    }
    for (const adminState of [...nonFinalStates, ...finalStates, null] as const) {
      expect(canValidateAdminCycle(cycle('CANCELLED', adminState))).toBe(false)
      expect(canValidateAdminCycle(cycle(null, adminState))).toBe(false)
    }
  })
})
