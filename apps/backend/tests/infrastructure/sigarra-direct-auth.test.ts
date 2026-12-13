import { describe, expect, it } from 'bun:test'

import { createSigarraDirectAuth } from '@/infrastructure/external/sigarra-direct-auth'
import { SIGARRA_LOGIN_ENDPOINT } from '@/infrastructure/external/sigarra-login'

type FetchCall = { url: string; init?: RequestInit }

const PROFILE_PREFIX = 'https://sigarra.up.pt/feup/pt/mob_fest_geral.perfil'

const loginOk = (cookie = 'SI_SECURITY=secret') =>
  new Response(null, { status: 200, headers: { 'Set-Cookie': `${cookie}; Path=/` } })

const profileJson = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function createFetchStub({
  login = () => loginOk(),
  profile = () => profileJson({ nome: 'Ana Silva' }),
}: {
  login?: () => Response
  profile?: (url: string, init?: RequestInit) => Response
} = {}) {
  const calls: FetchCall[] = []

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url
    calls.push({ url, init })

    if (url === SIGARRA_LOGIN_ENDPOINT) return login()
    if (url.startsWith(PROFILE_PREFIX)) return profile(url, init)
    throw new Error(`Unexpected fetch: ${url}`)
  }) as typeof fetch

  return { fetchImpl, calls }
}

describe('sigarra direct auth', () => {
  it('authenticates and returns the trimmed Sigarra name', async () => {
    const { fetchImpl, calls } = createFetchStub({
      profile: () => profileJson({ nome: '  Ana Silva  ' }),
    })

    const identity = await createSigarraDirectAuth(fetchImpl).authenticate('up202012345', 'password')

    expect(identity).toEqual({ name: 'Ana Silva' })
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({ url: SIGARRA_LOGIN_ENDPOINT, init: { method: 'POST' } })

    const profileUrl = new URL(calls[1]!.url)
    expect(profileUrl.searchParams.get('pv_codigo')).toBe('up202012345')
    expect(new Headers(calls[1]!.init?.headers).get('cookie')).toBe('SI_SECURITY=secret')
  })

  it('returns null without fetching the profile when Sigarra rejects the credentials', async () => {
    const { fetchImpl, calls } = createFetchStub({
      login: () => loginOk('HTTP_SESSION=not-authenticated'),
    })

    expect(await createSigarraDirectAuth(fetchImpl).authenticate('up1', 'wrong')).toBeNull()
    expect(calls).toHaveLength(1)
  })

  it('keeps the login when the profile endpoint fails', async () => {
    const { fetchImpl } = createFetchStub({
      profile: () => new Response(null, { status: 500 }),
    })

    expect(await createSigarraDirectAuth(fetchImpl).authenticate('up1', 'password')).toEqual({ name: null })
  })

  it('keeps the login when fetching the profile throws', async () => {
    const { fetchImpl } = createFetchStub({
      profile: () => {
        throw new Error('network down')
      },
    })

    expect(await createSigarraDirectAuth(fetchImpl).authenticate('up1', 'password')).toEqual({ name: null })
  })

  it('keeps the login when the profile has no usable name', async () => {
    for (const name of ['', '   ', 42]) {
      const { fetchImpl } = createFetchStub({ profile: () => profileJson({ nome: name }) })

      expect(await createSigarraDirectAuth(fetchImpl).authenticate('up1', 'password')).toEqual({ name: null })
    }
  })
})
