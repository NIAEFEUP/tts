import { describe, expect, it } from 'bun:test'

import { createChangeUserRole } from '@/application/use-cases/admin/change-user-role'
import type { AdminUserRepository, ChangeUserRoleInput } from '@/domain/ports/admin-user.repository'

describe('change user role use-case', () => {
  it('rejects a self role change without calling the repository', async () => {
    let called = false
    const changeRole = createChangeUserRole({
      users: {
        async changeRole() {
          called = true
          return { kind: 'ok', user: {} as never }
        },
      },
    })

    const result = await changeRole({ actorId: 'super-1', targetUserId: 'super-1', role: 'ADMIN' })

    expect(result).toEqual({ kind: 'self-role-change' })
    expect(called).toBe(false)
  })

  it('forwards another user role change to the repository', async () => {
    const input: ChangeUserRoleInput = { actorId: 'super-1', targetUserId: '202300001', role: 'ADMIN' }
    let received: ChangeUserRoleInput | undefined
    const users: Pick<AdminUserRepository, 'changeRole'> = {
      async changeRole(next) {
        received = next
        return {
          kind: 'ok',
          user: {
            id: next.targetUserId,
            name: 'Ana Silva',
            email: 'ana@up.pt',
            role: next.role,
            createdAt: new Date('2026-01-01T00:00:00Z'),
          },
        }
      },
    }
    const changeRole = createChangeUserRole({ users })

    const result = await changeRole(input)

    expect(received).toEqual(input)
    expect(result.kind).toBe('ok')
  })
})
