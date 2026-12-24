import { ENV } from 'varlock/env'

import { openApiTagGroups, openApiTags } from './tags'

export const openApiDocumentation = {
  info: {
    title: 'TTS API',
    version: '1.0.0',
    description: 'Course exchange platform API',
  },
  servers: [{ url: `http://localhost:${ENV.PORT}`, description: 'Development' }],
  tags: openApiTags,
  'x-tagGroups': openApiTagGroups,
  components: {
    securitySchemes: {
      sessionCookie: {
        type: 'apiKey' as const,
        in: 'cookie' as const,
        name: 'session',
      },
    },
  },
  security: [{ sessionCookie: [] }],
}
