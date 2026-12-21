import { t } from 'elysia'

/**
 * Integer path parameter that coerces a numeric URL segment to a number, like
 * `t.Integer()`, but without the `default: 0` Elysia injects into its string
 * branch.
 *
 * Elysia 1.4.32+ treats that synthetic default as a schema default and runs
 * `applySchemaDefaults` on route params. Bun's native route params object has
 * non-configurable properties, so `Object.defineProperty` throws and every
 * route with a numeric path param answers 500. Without a `default`, the
 * defaults pass is skipped. See issue #1135.
 *
 * Use this only for `params:`; query and response schemas can keep
 * `t.Integer()` because their input is a plain, cloneable object.
 */
export const integerParam = t
  .Transform(t.String({ pattern: '^-?\\d+$' }))
  .Decode((value) => Number(value))
  .Encode((value) => String(value))
