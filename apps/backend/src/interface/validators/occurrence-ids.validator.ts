import { t } from 'elysia'

import { ErrorCode, HttpError, VALIDATION_ERROR_MESSAGE } from '@/interface/errors/errors'

/** PostgreSQL integer range for catalog IDs and years. */
export const MIN_INT4 = -2147483648
export const MAX_INT4 = 2147483647

export const occurrenceIdsQuerySchema = t.String({ pattern: '^([0-9]+(,[0-9]+)*)?$' })

export function parseOccurrenceIds(ids: string): number[] {
  if (ids === '') return []
  const parsed = ids.split(',').map(Number)
  if (parsed.some((id) => id > MAX_INT4)) {
    throw new HttpError(ErrorCode.validationError, VALIDATION_ERROR_MESSAGE, 422)
  }
  return parsed
}

export const occurrenceIdsSchema = t
  .Transform(occurrenceIdsQuerySchema)
  .Decode(parseOccurrenceIds)
  .Encode((ids) => ids.join(','))
