export const SIGARRA_LOGIN_ENDPOINT = 'https://sigarra.up.pt/feup/pt/vld_validacao.validacao'

// Sigarra's WAF rejects clients without a browser-like User-Agent.
export const SIGARRA_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'

type Fetch = typeof fetch

/**
 * Signs in to Sigarra and returns the `Cookie` header to send on the following
 * requests, or `null` when Sigarra rejects the credentials.
 *
 * A successful login answers `200` with `SI_SECURITY` and `SI_SESSION`; a
 * failed one answers `200` with only `HTTP_SESSION`, so the presence of
 * `SI_SECURITY` is the success marker. Shared by the dev login and the
 * schedule refresh service account.
 */
export async function sigarraLogin({
  username,
  password,
  fetch: fetchImpl = fetch,
  timeoutMs,
}: {
  username: string
  password: string
  /** Injected in tests; defaults to the runtime `fetch`. */
  fetch?: Fetch
  /** Optional request timeout, in milliseconds. */
  timeoutMs?: number
}): Promise<string | null> {
  const response = await fetchImpl(SIGARRA_LOGIN_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': SIGARRA_USER_AGENT,
    },
    body: new URLSearchParams({ p_user: username, p_pass: password }),
    redirect: 'manual',
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  })

  const cookie = response.headers
    .getSetCookie()
    .map((header) => header.split(';')[0])
    .join('; ')

  return cookie.includes('SI_SECURITY') ? cookie : null
}
