import type { ApiTag } from './tags'

type ApiDetailInput = {
  tag: ApiTag
  summary: string
  operationId: string
  description?: string
  public?: boolean
  deprecated?: boolean
}

export function apiDetail({
  tag,
  summary,
  operationId,
  description,
  public: isPublic = false,
  deprecated = false,
}: ApiDetailInput) {
  return {
    tags: [tag],
    summary,
    operationId,
    ...(description !== undefined ? { description } : {}),
    ...(isPublic ? { security: [] } : {}),
    ...(deprecated ? { deprecated: true } : {}),
  }
}
