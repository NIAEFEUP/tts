import { describe, expect, it } from 'bun:test'
import type { AuthUser } from '@/core/auth/user'
import type { AuthConfig } from '@/core/config/auth'
import type { DevAuthenticator } from '@/domain/ports/dev-authenticator'
import { authCompatRoutes } from '@/interface/routes/auth/auth-compat.routes'
import {
  TEST_SESSION_TOKEN,
  TEST_USER,
  createFakeDevAuthenticator,
  createFakeSessions,
  createFakeUsers,
  createRejectingDevAuthenticator,
  createTestAuthConfig,
  getCookie,
} from '../support/auth-test-utils'
import { createRequester } from '../support/http-test-utils'

// The legacy frontend shims share the same fake repositories and config as the
// canonical auth tests (`auth-test-utils`); only the routes under test differ.

// Dev login has no email claim, hence `email: null`.
const USER: AuthUser = { ...TEST_USER, email: null }

function buildApp(
  overrides: Partial<AuthConfig> = {},
  { devAuthenticator = createFakeDevAuthenticator() }: { devAuthenticator?: DevAuthenticator } = {},
) {
  return authCompatRoutes({
    users: createFakeUsers(USER),
    sessions: createFakeSessions(USER),
    sigarraDirect: devAuthenticator,
    config: createTestAuthConfig(overrides),
  })
}

describe('auth compat routes', () => {
  it('aliases the legacy login link to the canonical route', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/oidc-auth/authenticate/?return_to=http://localhost:3100/x')

    expect(res.status).toBe(302)
    expect(res.location).toBe('http://localhost/v1/auth/login?return_to=http%3A%2F%2Flocalhost%3A3100%2Fx')
  })

  it('prepends the deployment mount prefix to the canonical login link', async () => {
    const { get } = createRequester(buildApp({ publicApiPrefix: '/api' }))
    const res = await get('/oidc-auth/authenticate/', { origin: 'http://tts.niaefeup.pt' })

    expect(res.status).toBe(302)
    expect(res.location).toBe('http://tts.niaefeup.pt/api/v1/auth/login')
  })

  it('keeps the https scheme when behind a TLS proxy', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/oidc-auth/authenticate/', {
      origin: 'http://tts-dev.niaefeup.pt',
      headers: { 'x-forwarded-proto': 'https' },
    })

    expect(res.location).toBe('https://tts-dev.niaefeup.pt/v1/auth/login')
  })

  it('returns the legacy session shape at /auth/info/', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/auth/info/', { cookie: `session=${TEST_SESSION_TOKEN}` })

    expect(res.body).toEqual({
      signed: true,
      username: USER.id,
      name: USER.name,
      eligible_exchange: false,
      is_admin: false,
    })
  })

  it('reports anonymous at /auth/info/ without a session', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/auth/info/', { authenticated: false })

    expect(res.body).toEqual({ signed: false })
  })

  it('hides /sigarra_login/ unless enabled', async () => {
    const { post } = createRequester(buildApp())
    const res = await post('/sigarra_login/', { body: { username: 'up1', password: 'pw' } })

    expect(res.status).toBe(404)
  })

  it('issues a session through /sigarra_login/ when enabled', async () => {
    const { post } = createRequester(buildApp({ devLoginEnabled: true }))
    const res = await post('/sigarra_login/', { body: { username: 'up1', password: 'pw' } })

    expect(res.status).toBe(200)
    expect(getCookie(res, 'session')).toBeTruthy()
  })

  it('revokes the session at /oidc-auth/logout/', async () => {
    const { get, post } = createRequester(buildApp())
    const res = await post('/oidc-auth/logout/', { cookie: `session=${TEST_SESSION_TOKEN}` })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ signed: false })
    expect(getCookie(res, 'session')).toBe('')

    const info = await get('/auth/info/', { cookie: `session=${TEST_SESSION_TOKEN}` })
    expect(info.body).toEqual({ signed: false })
  })

  it('reports /sigarra_login/ as unconfigured when no credentials exist', async () => {
    const { post } = createRequester(buildApp({ devLoginEnabled: true, devAccount: { username: '', password: '' } }))
    const res = await post('/sigarra_login/')

    expect(res.status).toBe(503)
    expect(res.body).toEqual({
      error: 'Dev login is not configured (set SIGARRA_USERNAME / SIGARRA_PASSWORD)',
      code: 'dev-login-not-configured',
    })
  })

  it('answers invalid-credentials when Sigarra rejects /sigarra_login/', async () => {
    const { post } = createRequester(
      buildApp(
        { devLoginEnabled: true, devAccount: { username: 'up1', password: 'pw' } },
        { devAuthenticator: createRejectingDevAuthenticator() },
      ),
    )
    const res = await post('/sigarra_login/', { body: { username: 'up1', password: 'pw' } })

    expect(res.status).toBe(401)
    expect(res.body).toEqual({
      error: 'Invalid Sigarra credentials',
      code: 'invalid-credentials',
    })
  })
})
