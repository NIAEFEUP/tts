import type {
  AdminUserRepository,
  OccurrenceScopeInput,
  UserScopeMutationOutcome,
} from '@/domain/ports/admin-user.repository'

export type SetOccurrenceScope = (input: OccurrenceScopeInput) => Promise<UserScopeMutationOutcome>

export function createGrantOccurrenceScope(deps: {
  users: Pick<AdminUserRepository, 'grantOccurrenceScope'>
}): SetOccurrenceScope {
  return (input) => deps.users.grantOccurrenceScope(input)
}

export function createRevokeOccurrenceScope(deps: {
  users: Pick<AdminUserRepository, 'revokeOccurrenceScope'>
}): SetOccurrenceScope {
  return (input) => deps.users.revokeOccurrenceScope(input)
}
