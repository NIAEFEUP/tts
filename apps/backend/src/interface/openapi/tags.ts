export const API_TAGS = {
  health: { description: 'Health check endpoints' },
  auth: { description: 'Authentication and session endpoints' },
  faculties: { description: 'Faculty catalog' },
  courses: { description: 'Course catalog' },
  'course-units': { description: 'Abstract course unit catalog' },
  occurrences: { description: 'Concrete occurrences of a course unit' },
  classes: { description: 'Classes offered for an occurrence' },
  slots: { description: 'Schedule slots and their professors' },
  users: { description: 'Current-user and planner endpoints' },
  students: { description: 'Student lookup endpoints' },
  'enrollment-requests': { description: 'Student enrollment and drop requests' },
  exchanges: { description: 'Exchange offers, claims and verification' },
  'admin-scopes': { description: 'Courses and occurrences an admin can manage' },
  'admin-exchanges': { description: 'Admin exchange review, decisions and urgent assignment' },
  'admin-enrollment-requests': { description: 'Admin enrollment request review and decisions' },
  'admin-users': { description: 'Admin user roles and administrative scopes' },
  'admin-changes': { description: 'Admin activity and change log' },
  'auth-compat': { description: 'Legacy auth routes for the un-migrated frontend' },
} as const

export type ApiTag = keyof typeof API_TAGS

export const openApiTags = Object.entries(API_TAGS).map(([name, tag]) => ({
  name,
  description: tag.description,
}))

export const openApiTagGroups: Array<{ name: string; tags: ApiTag[] }> = [
  { name: 'System', tags: ['health'] },
  { name: 'Authentication', tags: ['auth', 'auth-compat'] },
  { name: 'Catalog', tags: ['faculties', 'courses', 'course-units', 'occurrences', 'classes', 'slots'] },
  { name: 'Planner', tags: ['users', 'students', 'enrollment-requests'] },
  { name: 'Exchanges', tags: ['exchanges'] },
  {
    name: 'Admin',
    tags: ['admin-scopes', 'admin-exchanges', 'admin-enrollment-requests', 'admin-users', 'admin-changes'],
  },
]
