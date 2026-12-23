export const openApiDocumentation = {
  info: {
    title: 'TTS API',
    version: '1.0.0',
    description: 'Course exchange platform API',
  },
  tags: [
    { name: 'health', description: 'Health check endpoints' },
    { name: 'auth', description: 'Authentication and session endpoints' },
    { name: 'auth-compat', description: 'Legacy auth routes for the un-migrated frontend' },
    { name: 'faculties', description: 'Faculty catalog' },
    { name: 'courses', description: 'Course catalog' },
    { name: 'course-units', description: 'Abstract course unit catalog' },
    { name: 'occurrences', description: 'Concrete occurrences of a course unit' },
    { name: 'users', description: 'Current-user and planner endpoints' },
    { name: 'enrollment-requests', description: 'Student enrollment and drop requests' },
    { name: 'students', description: 'Student lookup endpoints' },
  ],
}
