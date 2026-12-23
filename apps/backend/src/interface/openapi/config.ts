import { openApiTagGroups, openApiTags } from './tags'

export const openApiDocumentation = {
  info: {
    title: 'TTS API',
    version: '1.0.0',
    description: 'Course exchange platform API',
  },
  tags: openApiTags,
  'x-tagGroups': openApiTagGroups,
}
