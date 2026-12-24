import { SIGARRA_USER_AGENT, sigarraLogin } from './sigarra-login'

export const SIGARRA_REQUEST_TIMEOUT_MS = 10_000

type Fetch = typeof fetch

export type SigarraSessionGetOptions = {
  /** Request `Accept` header; defaults to `application/json`. */
  accept?: string
}

export type SigarraSession = {
  /** GET as the service account, signing in on first use and once more on 403. */
  get(url: URL, options?: SigarraSessionGetOptions): Promise<Response>
}

/**
 * A small cookie cache around Sigarra's username/password login. The service
 * account is the same one the legacy backend used; the mobile endpoints answer
 * 403 without a session, so every request carries its cookies.
 */
export function createSigarraSession({
  username,
  password,
  fetchImpl,
  timeoutMs = SIGARRA_REQUEST_TIMEOUT_MS,
}: {
  username: string
  password: string
  fetchImpl: Fetch
  timeoutMs?: number
}): SigarraSession {
  let cookies: string | null = null
  // Bumped on every successful sign-in. A 403 only invalidates the session it
  // was sent with; otherwise a late 403 from a request made with the old
  // cookie would clear the fresh one and trigger a login storm.
  let cookieGeneration = 0
  let signInPromise: Promise<string> | null = null

  async function signIn(): Promise<string> {
    if (!username || !password) {
      throw new Error('Sigarra service account is not configured (SIGARRA_USERNAME / SIGARRA_PASSWORD)')
    }

    const cookie = await sigarraLogin({ username, password, fetch: fetchImpl, timeoutMs })
    if (!cookie) throw new Error('Sigarra service account login failed')
    return cookie
  }

  function ensureCookies(): Promise<string> {
    if (cookies) return Promise.resolve(cookies)

    signInPromise ??= signIn()
      .then((cookie) => {
        cookies = cookie
        cookieGeneration++
        return cookie
      })
      .finally(() => {
        signInPromise = null
      })

    return signInPromise
  }

  function request(url: URL, cookie: string, accept: string): Promise<Response> {
    return fetchImpl(url, {
      headers: { 'User-Agent': SIGARRA_USER_AGENT, Accept: accept, Cookie: cookie },
      signal: AbortSignal.timeout(timeoutMs),
    })
  }

  return {
    async get(url, options) {
      const accept = options?.accept ?? 'application/json'
      const cookie = await ensureCookies()
      const generation = cookieGeneration
      const response = await request(url, cookie, accept)
      if (response.status !== 403) return response

      // The service-account session expired: sign in again and retry once.
      // Only clear the cache if no concurrent request has refreshed it since
      // this one was sent, so a late 403 cannot throw away a fresh cookie.
      if (cookieGeneration === generation) cookies = null
      return request(url, await ensureCookies(), accept)
    },
  }
}
