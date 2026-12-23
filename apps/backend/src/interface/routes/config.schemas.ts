import { t } from 'elysia'

import { MAX_ACTIVE_TERM_YEAR, MIN_ACTIVE_TERM_YEAR } from '@/domain/value-objects/active-term'

/** The active term as the API exposes it: `{ year, semester }`. */
export const activeTermSchema = t.Object({
  year: t.Integer(),
  semester: t.Union([t.Literal(1), t.Literal(2)]),
})

/** Shared by `GET /v1/config` and the admin single-term responses. */
export const activeTermEnvelopeSchema = t.Object({ activeTerm: activeTermSchema })

/** Body of `PUT /v1/admin/config/term`. */
export const setActiveTermBodySchema = t.Object({
  year: t.Integer({ minimum: MIN_ACTIVE_TERM_YEAR, maximum: MAX_ACTIVE_TERM_YEAR }),
  semester: t.Union([t.Literal(1), t.Literal(2)]),
})

/** Catalog coverage for a term, shown next to the admin term form. */
export const termCatalogSchema = t.Object({
  year: t.Integer(),
  semester: t.Union([t.Literal(1), t.Literal(2)]),
  courses: t.Integer(),
  occurrences: t.Integer(),
  classesSynced: t.Integer(),
})

export const adminActiveTermSchema = t.Object({
  activeTerm: activeTermSchema,
  catalog: termCatalogSchema,
})

/** Optional term preview query for `GET /v1/admin/config/term`. */
export const adminActiveTermQuerySchema = t.Object({
  year: t.Optional(t.Integer({ minimum: MIN_ACTIVE_TERM_YEAR, maximum: MAX_ACTIVE_TERM_YEAR })),
  // Query params arrive as strings, so validate the range and narrow in the handler.
  semester: t.Optional(t.Integer({ minimum: 1, maximum: 2 })),
})

/** Result of `POST /v1/admin/config/term/schedules/check`. */
export const termScheduleCheckSchema = t.Object({
  year: t.Integer(),
  semester: t.Union([t.Literal(1), t.Literal(2)]),
  total: t.Integer(),
  withSchedule: t.Integer(),
  withoutSchedule: t.Integer(),
  failed: t.Integer(),
})
