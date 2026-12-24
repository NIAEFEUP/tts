/** The `{ error, code }` body every API failure returns. */
export type ApiErrorBody = {
  error: string
  code: string
}

/**
 * Reads the body of an Eden treaty2 error. HTTP failures resolve as an
 * `EdenFetchError` with `status` and `value`, where `value` is the parsed body.
 * Missing or malformed bodies return `null` so callers can use their own
 * fallback.
 */
export const readEdenError = (error: unknown): ApiErrorBody | null => {
  if (typeof error !== 'object' || error === null || !('value' in error)) return null

  const value = (error as { value?: unknown }).value
  if (typeof value !== 'object' || value === null) return null

  const body = value as { error?: unknown; code?: unknown }
  if (typeof body.error !== 'string' || typeof body.code !== 'string') return null

  return { error: body.error, code: body.code }
}

const API_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'A sessão expirou. É necessário iniciar sessão novamente.',
  forbidden: 'Sem permissão para realizar esta ação.',
  'validation-error': 'Os dados enviados não são válidos.',
  'internal-error': 'Ocorreu um erro inesperado.',
  'invalid-period-range': 'A data de início deve ser anterior à data de fim.',
  'exchange-period-overlap': 'Este período de troca sobrepõe-se a outro período existente.',
  'exchange-period-has-pending-requests':
    'Não é possível alterar ou remover este período porque existem pedidos de troca pendentes.',
  'exchange-period-not-found': 'Este período de troca já não existe.',
  'course-not-found': 'O curso selecionado já não existe.',
  'occurrence-not-found': 'A cadeira selecionada já não existe.',
}

/**
 * Portuguese message for an API error. The backend's `error` text is English,
 * so a code without copy uses the caller's `fallback`.
 */
export const edenErrorMessage = (error: unknown, fallback: string, overrides: Record<string, string> = {}): string => {
  const apiError = readEdenError(error)
  if (!apiError) return fallback

  return overrides[apiError.code] ?? API_ERROR_MESSAGES[apiError.code] ?? fallback
}
