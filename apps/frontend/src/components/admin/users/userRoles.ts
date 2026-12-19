import type { AdminRole } from '../../../api/services/adminService'

export const ADMIN_ROLES: AdminRole[] = ['USER', 'ADMIN', 'SUPERUSER']

export const ROLE_LABELS: Record<AdminRole, string> = {
  USER: 'Utilizador',
  ADMIN: 'Admin',
  SUPERUSER: 'Superuser',
}

export const ROLE_BADGE_VARIANTS: Record<AdminRole, 'neutral' | 'success' | 'info'> = {
  USER: 'neutral',
  ADMIN: 'success',
  SUPERUSER: 'info',
}

/** The Portuguese action label shown in the role-change confirmation dialog. */
export const roleChangeActionLabel = (from: AdminRole, to: AdminRole): string => {
  if (to === 'USER') return 'Definir como Utilizador'
  if (to === 'ADMIN') return from === 'USER' ? 'Promover a Admin' : 'Definir como Admin'
  return from === 'SUPERUSER' ? 'Definir como Superuser' : 'Promover a Superuser'
}
