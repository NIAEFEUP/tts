import type { GlobalUserAdminChange } from '@/domain/ports/admin-user.repository'
import {
  toUserAdminChangeResponse,
  type CourseScopeAdminChangeResponse,
  type OccurrenceScopeAdminChangeResponse,
  type RoleAdminChangeResponse,
  type UserAdminChangeResponse,
} from '@/interface/routes/admin/admin-users.presenter'

type WithTargetUser<T extends UserAdminChangeResponse> = T & {
  user: { id: string; name: string }
}

export type GlobalUserAdminChangeResponse =
  | WithTargetUser<RoleAdminChangeResponse>
  | (WithTargetUser<CourseScopeAdminChangeResponse> & {
      course: { id: number; acronym: string; name: string } | null
    })
  | (WithTargetUser<OccurrenceScopeAdminChangeResponse> & {
      occurrence: { id: number; year: number; acronym: string; name: string } | null
    })

export function toGlobalUserAdminChangeResponse(change: GlobalUserAdminChange): GlobalUserAdminChangeResponse {
  const response = toUserAdminChangeResponse(change)
  switch (response.kind) {
    case 'ROLE':
      return { ...response, user: change.user }
    case 'COURSE_SCOPE':
      return {
        ...response,
        user: change.user,
        course: change.kind === 'COURSE_SCOPE' ? change.course : null,
      }
    case 'OCCURRENCE_SCOPE':
      return {
        ...response,
        user: change.user,
        occurrence: change.kind === 'OCCURRENCE_SCOPE' ? change.occurrence : null,
      }
  }
}
