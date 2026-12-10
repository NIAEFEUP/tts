// Dev-only credential check against Sigarra, used by `POST /v1/auth/dev-login`
// and the `/sigarra_login/` shim when federated (OIDC) auth is off.
//
// Once logged in, the mobile profile endpoint (`mob_fest_geral.perfil`) returns
// the student's real name.

import type { DevAuthenticator, DevIdentity } from '@/domain/ports/dev-authenticator'
import { SIGARRA_USER_AGENT, sigarraLogin } from './sigarra-login'

const SIGARRA_PROFILE_ENDPOINT = 'https://sigarra.up.pt/feup/pt/mob_fest_geral.perfil'

async function fetchStudentName(nmec: string, cookieHeader: string): Promise<string | null> {
  try {
    const url = `${SIGARRA_PROFILE_ENDPOINT}?pv_codigo=${encodeURIComponent(nmec)}`
    const response = await fetch(url, {
      headers: { 'User-Agent': SIGARRA_USER_AGENT, Cookie: cookieHeader },
    })
    if (!response.ok) return null

    const profile = (await response.json()) as { nome?: unknown }
    return typeof profile.nome === 'string' && profile.nome.trim() ? profile.nome.trim() : null
  } catch {
    // Name is best-effort — a scrape failure must not break the login.
    return null
  }
}

export function createSigarraDirectAuth(): DevAuthenticator {
  return {
    async authenticate(username, password): Promise<DevIdentity | null> {
      const cookieHeader = await sigarraLogin({ username, password })
      if (!cookieHeader) return null

      return { name: await fetchStudentName(username, cookieHeader) }
    },
  }
}
