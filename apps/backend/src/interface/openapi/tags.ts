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
  admin: { description: 'Admin-scoped exchange, enrollment, user and activity endpoints' },
  'auth-compat': { description: 'Legacy auth routes for the un-migrated frontend' },
} as const

export type ApiTag = keyof typeof API_TAGS

export const openApiTags = Object.entries(API_TAGS).map(([name, tag]) => ({
  name,
  description: tag.description,
}))
