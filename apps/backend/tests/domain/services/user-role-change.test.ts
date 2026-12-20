import { describe, expect, it } from 'bun:test'

import { evaluateUserRoleChange } from '@/domain/services/user-role-change'

const base = {
  actorId: 'super-1',
  actorRole: 'SUPERUSER',
  targetUserId: 'user-1',
  fromRole: 'USER',
  toRole: 'ADMIN',
  superuserCount: 2,
} as const

describe('evaluateUserRoleChange', () => {
  it('rejects an actor that is no longer a superuser', () => {
    expect(evaluateUserRoleChange({ ...base, actorRole: 'ADMIN' })).toEqual({
      kind: 'rejected',
      reason: 'actor-not-superuser',
    })
  })

  it('rejects changing the actor own role before any other rule', () => {
    expect(
      evaluateUserRoleChange({ ...base, targetUserId: 'super-1', fromRole: 'SUPERUSER', toRole: 'SUPERUSER' }),
    ).toEqual({ kind: 'rejected', reason: 'self-role-change' })
  })

  it('rejects setting the role the user already has', () => {
    expect(evaluateUserRoleChange({ ...base, fromRole: 'ADMIN', toRole: 'ADMIN' })).toEqual({
      kind: 'rejected',
      reason: 'same-role',
    })
  })

  it('rejects demoting the last remaining superuser', () => {
    expect(evaluateUserRoleChange({ ...base, fromRole: 'SUPERUSER', toRole: 'ADMIN', superuserCount: 1 })).toEqual({
      kind: 'rejected',
      reason: 'last-superuser',
    })
    expect(evaluateUserRoleChange({ ...base, fromRole: 'SUPERUSER', toRole: 'USER', superuserCount: 1 })).toEqual({
      kind: 'rejected',
      reason: 'last-superuser',
    })
  })

  it('allows demoting a superuser when another one remains', () => {
    expect(evaluateUserRoleChange({ ...base, fromRole: 'SUPERUSER', toRole: 'USER', superuserCount: 2 })).toEqual({
      kind: 'allowed',
    })
  })

  it('allows every promotion and cross-tier change', () => {
    const changes = [
      ['USER', 'ADMIN'],
      ['USER', 'SUPERUSER'],
      ['ADMIN', 'USER'],
      ['ADMIN', 'SUPERUSER'],
      ['SUPERUSER', 'ADMIN'],
    ] as const

    for (const [fromRole, toRole] of changes) {
      expect(evaluateUserRoleChange({ ...base, fromRole, toRole, superuserCount: 2 })).toEqual({ kind: 'allowed' })
    }
  })
})
