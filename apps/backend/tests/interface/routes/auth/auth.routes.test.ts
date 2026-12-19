import { describe, expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import type { DevAuthenticator } from '@/domain/ports/dev-authenticator'
import type { IdentityProvider } from '@/domain/ports/identity-provider'
import { authRoutes } from '@/interface/routes/auth/auth.routes'
import { errorHandler } from '@/interface/middleware/error-handler'
import {
  ADMIN,
  TEST_SESSION_TOKEN,
  createFailingIdentityProvider,
  createFakeDevAuthenticator,
  createFakeIdentityProvider,
  createFakeSessions,
  createFakeUsers,
  createRejectingDevAuthenticator,
  createTestAuthConfig,
  getCookie,
  getSetCookie,
} from '../support/auth-test-utils'
import { UNAUTHORIZED_BODY } from '../support/catalog-test-utils'
import { createRequester } from '../support/http-test-utils'

// The OIDC flow is driven end to end: `/login` sets the state cookie, the
// callback verifies it and mints a session, and `/me` resolves that session
// against the fake repositories from `auth-test-utils`.

const ADMIN_USER = ADMIN

function buildApp(
  config = createTestAuthConfig(),
  {
    provider = createFakeIdentityProvider(ADMIN_USER),
    devAuthenticator = createFakeDevAuthenticator(),
    user = ADMIN_USER,
  }: { provider?: IdentityProvider; devAuthenticator?: DevAuthenticator; user?: typeof ADMIN_USER } = {},
) {
  // Mirror `main.ts`: the global error handler turns a thrown `HttpError` into
  // the `{ error, code }` body the frontend (and these tests) expect.
  return new Elysia().use(errorHandler).use(
    authRoutes({
      provider,
      users: createFakeUsers(user),
      sessions: createFakeSessions(user),
      sigarraDirect: devAuthenticator,
      config,
    }),
  )
}

describe('auth routes', () => {
  it('redirects to the IdP and stores state', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/v1/auth/login')

    expect(res.status).toBe(302)
    expect(res.location).toContain('https://idp.test/authorize')
    expect(getCookie(res, 'oidc_state')).toBeTruthy()
  })

  it('sanitises return_to before storing it', async () => {
    const { get } = createRequester(buildApp())

    const hostile = await get('/v1/auth/login?return_to=https%3A%2F%2Fevil.example%2Fphish')
    const relative = await get('/v1/auth/login?return_to=%2Fplanner%3Ftab%3D1')

    expect(hostile.status).toBe(302)
    expect(decodeURIComponent(getCookie(hostile, 'oidc_return_to') ?? '')).toBe('http://localhost:3100/')
    expect(relative.status).toBe(302)
    expect(decodeURIComponent(getCookie(relative, 'oidc_return_to') ?? '')).toBe('http://localhost:3100/planner?tab=1')
  })

  it('marks the OIDC state cookies as HttpOnly, SameSite=Lax and Secure when configured', async () => {
    const { get } = createRequester(buildApp(createTestAuthConfig({ secureCookies: true })))
    const res = await get('/v1/auth/login')

    for (const name of ['oidc_state', 'oidc_return_to']) {
      const header = getSetCookie(res, name)
      expect(header).toContain('HttpOnly')
      expect(header).toContain('SameSite=Lax')
      expect(header).toContain('Secure')
      expect(header).toContain('Path=/')
      expect(header).toContain('Max-Age=600')
    }
  })

  it('omits Secure from the cookies on an insecure (dev) origin', async () => {
    const { get } = createRequester(buildApp(createTestAuthConfig({ secureCookies: false })))
    const res = await get('/v1/auth/login')

    const header = getSetCookie(res, 'oidc_state')
    expect(header).toContain('HttpOnly')
    expect(header).toContain('SameSite=Lax')
    expect(header).not.toContain('Secure')
  })

  it('returns 503 when OIDC is not configured', async () => {
    const { get } = createRequester(
      buildApp(createTestAuthConfig({ oidcConfigured: false, clientId: '', clientSecret: '' })),
    )
    const res = await get('/v1/auth/login')

    expect(res.status).toBe(503)
    expect(res.body).toMatchObject({ code: 'oidc-not-configured' })
  })

  it('completes the callback: sets a session cookie and redirects to the frontend', async () => {
    const { get } = createRequester(buildApp())

    const login = await get('/v1/auth/login')
    const state = getCookie(login, 'oidc_state')

    const callback = await get(`/v1/auth/callback?code=abc&state=${state}`, {
      cookie: `oidc_state=${state}`,
    })

    expect(callback.status).toBe(302)
    expect(callback.location).toBe('http://localhost:3100/')
    expect(getCookie(callback, 'session')).toBeTruthy()

    const session = getSetCookie(callback, 'session')
    expect(session).toContain('HttpOnly')
    expect(session).toContain('SameSite=Lax')
    expect(session).toContain('Path=/')
    expect(session).toContain(`Max-Age=${createTestAuthConfig().sessionTtlSeconds}`)
  })

  it('rejects a callback with a mismatched state', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/v1/auth/callback?code=abc&state=forged', {
      cookie: 'oidc_state=expected',
    })

    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'oidc-state-mismatch' })
  })

  it('returns the IdP error instead of completing the login', async () => {
    const { get } = createRequester(buildApp())

    const described = await get('/v1/auth/callback?error=access_denied&error_description=User%20denied%20the%20request')
    const bare = await get('/v1/auth/callback?error=server_error')

    expect(described.status).toBe(401)
    expect(described.body).toEqual({
      error: 'User denied the request',
      code: 'oidc-auth-error',
    })
    expect(bare.status).toBe(401)
    expect(bare.body).toEqual({ error: 'server_error', code: 'oidc-auth-error' })
  })

  it('rejects a callback without an authorization code', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/v1/auth/callback')

    expect(res.status).toBe(400)
    expect(res.body).toEqual({
      error: 'Missing authorization code',
      code: 'oidc-missing-code',
    })
  })

  it('answers 502 and logs when the provider exchange fails', async () => {
    const { get } = createRequester(buildApp(createTestAuthConfig(), { provider: createFailingIdentityProvider() }))
    const login = await get('/v1/auth/login')
    const state = getCookie(login, 'oidc_state')

    const consoleError = console.error
    const logged: unknown[][] = []
    console.error = (...args: unknown[]) => {
      logged.push(args)
    }

    try {
      const callback = await get(`/v1/auth/callback?code=abc&state=${state}`, {
        cookie: `oidc_state=${state}`,
      })

      expect(callback.status).toBe(502)
      expect(callback.body).toEqual({
        error: 'Failed to complete Sigarra login',
        code: 'oidc-callback-failed',
      })
    } finally {
      console.error = consoleError
    }

    expect(logged).toHaveLength(1)
  })

  it('rejects /me without a session with a 401', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/v1/auth/me', { authenticated: false })

    expect(res.status).toBe(401)
    expect(res.contentType).toMatch(/^application\/json/)
    expect(res.body).toEqual(UNAUTHORIZED_BODY)
  })

  it('rejects /me with an unrecognised session cookie', async () => {
    const { get } = createRequester(buildApp())
    const res = await get('/v1/auth/me', { cookie: 'session=forged' })

    expect(res.status).toBe(401)
    expect(res.body).toEqual(UNAUTHORIZED_BODY)
  })

  it('reports the user on /me with a valid session cookie', async () => {
    const { get } = createRequester(buildApp())

    const login = await get('/v1/auth/login')
    const state = getCookie(login, 'oidc_state')
    const callback = await get(`/v1/auth/callback?code=abc&state=${state}`, {
      cookie: `oidc_state=${state}`,
    })
    const session = getCookie(callback, 'session')

    const me = await get('/v1/auth/me', { cookie: `session=${session}` })

    expect(me.status).toBe(200)
    expect(me.body).toEqual({
      signed: true,
      id: ADMIN_USER.id,
      name: ADMIN_USER.name,
      email: ADMIN_USER.email,
      isAdmin: true,
      role: 'ADMIN',
    })
  })

  it('clears the session on logout', async () => {
    const { get, post } = createRequester(buildApp())
    const res = await post('/v1/auth/logout', { cookie: `session=${TEST_SESSION_TOKEN}` })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ signed: false })

    const me = await get('/v1/auth/me', { cookie: `session=${TEST_SESSION_TOKEN}` })

    expect(me.status).toBe(401)
    expect(me.body).toEqual(UNAUTHORIZED_BODY)
  })

  it('logs in via dev-login using the configured account (no body)', async () => {
    const { post } = createRequester(
      buildApp(createTestAuthConfig({ devLoginEnabled: true, devAccount: { username: 'up1', password: 'pw' } })),
    )
    const res = await post('/v1/auth/dev-login')

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ signed: true })
    expect(getCookie(res, 'session')).toBeTruthy()

    const session = getSetCookie(res, 'session')
    expect(session).toContain('HttpOnly')
    expect(session).toContain('SameSite=Lax')
    expect(session).toContain('Path=/')
  })

  it('refuses the configured dev-login fallback for a SUPERUSER but allows explicit credentials', async () => {
    const superuser = { ...ADMIN_USER, role: 'SUPERUSER' as const }
    const config = createTestAuthConfig({
      devLoginEnabled: true,
      devAccount: { username: 'up1', password: 'pw' },
    })

    const fallback = await createRequester(buildApp(config, { user: superuser })).post('/v1/auth/dev-login')
    expect(fallback.status).toBe(401)
    expect(fallback.body).toEqual({
      error: 'Invalid Sigarra credentials',
      code: 'invalid-credentials',
    })
    expect(getCookie(fallback, 'session')).toBeNull()

    const explicit = await createRequester(buildApp(config, { user: superuser })).post('/v1/auth/dev-login', {
      body: { username: 'up1', password: 'pw' },
    })
    expect(explicit.status).toBe(200)
    expect(explicit.body).toMatchObject({ signed: true, role: 'SUPERUSER' })
  })

  it('hides dev-login when disabled', async () => {
    const { post } = createRequester(buildApp(createTestAuthConfig({ devLoginEnabled: false })))
    const res = await post('/v1/auth/dev-login')

    expect(res.status).toBe(404)
  })

  it('reports dev-login as unconfigured when no credentials exist', async () => {
    const { post } = createRequester(
      buildApp(createTestAuthConfig({ devLoginEnabled: true, devAccount: { username: '', password: '' } })),
    )
    const res = await post('/v1/auth/dev-login')

    expect(res.status).toBe(503)
    expect(res.body).toMatchObject({ code: 'dev-login-not-configured' })
  })

  it('answers invalid-credentials when Sigarra rejects the dev login', async () => {
    const { post } = createRequester(
      buildApp(createTestAuthConfig({ devLoginEnabled: true, devAccount: { username: 'up1', password: 'pw' } }), {
        devAuthenticator: createRejectingDevAuthenticator(),
      }),
    )
    const res = await post('/v1/auth/dev-login')

    expect(res.status).toBe(401)
    expect(res.body).toEqual({
      error: 'Invalid Sigarra credentials',
      code: 'invalid-credentials',
    })
  })
})
