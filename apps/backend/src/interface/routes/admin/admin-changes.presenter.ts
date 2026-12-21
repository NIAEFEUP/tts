import type { GlobalUserAdminChange } from '@/domain/ports/admin-user.repository'
import { toUserAdminChangeResponse, type UserAdminChangeResponse } from '@/interface/routes/admin/admin-users.presenter'

export type GlobalUserAdminChangeResponse = UserAdminChangeResponse & {
  user: { id: string; name: string }
}

export function toGlobalUserAdminChangeResponse(change: GlobalUserAdminChange): GlobalUserAdminChangeResponse {
  return { ...toUserAdminChangeResponse(change), user: change.user }
}
