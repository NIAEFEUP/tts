import { describe, expect, it } from 'bun:test'

import {
  createSigarraOidcProvider,
  OidcExchangeError,
  type SigarraOidcConfig,
} from '@/infrastructure/external/sigarra-oidc.provider'

type FetchCall = { url: string; init?: RequestInit }

const config: SigarraOidcConfig = {
  clientId: 'client',
  clientSecret: 'secret',
  redirectUri: 'http://localhost:3000/v1/auth/callback',
  authorizeEndpoint: 'https://idp.test/authorize',
  tokenEndpoint: 'https://idp.test/token',
  userinfoEndpoint: 'https://idp.test/userinfo',
  scopes: 'openid profile email',
}

function createFetchStub({
  token = () => Response.json({ access_token: 'access-token' }),
  userinfo = () => Response.json({ nmec: 'up202012345', name: 'Ana Silva', email: 'ana@up.pt' }),
}: {
  token?: () => Response
  userinfo?: () => Response
} = {}) {
  const calls: FetchCall[] = []

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url
    calls.push({ url, init })

    if (url === config.tokenEndpoint) return token()
    if (url === config.userinfoEndpoint) return userinfo()
    throw new Error(`Unexpected fetch: ${url}`)
  }) as typeof fetch

  return { provider: createSigarraOidcProvider(config, fetchImpl), calls }
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.catch((error: unknown) => error)
}

describe('sigarra OIDC provider', () => {
  it('builds the authorization URL with the configured client and state', () => {
    const { provider } = createFetchStub()
    const url = new URL(provider.authorizationUrl({ state: 'state-1' }))

    expect(`${url.origin}${url.pathname}`).toBe(config.authorizeEndpoint)
    expect(url.searchParams.get('client_id')).toBe('client')
    expect(url.searchParams.get('redirect_uri')).toBe(config.redirectUri)
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe(config.scopes)
    expect(url.searchParams.get('state')).toBe('state-1')
  })

  it('exchanges the code, sends the credentials and maps the claims', async () => {
    const { provider, calls } = createFetchStub()

    const claims = await provider.exchangeCodeForUser('auth-code')

    expect(claims).toEqual({ nmec: '202012345', name: 'Ana Silva', email: 'ana@up.pt' })
    expect(calls.map((call) => call.url)).toEqual([config.tokenEndpoint, config.userinfoEndpoint])

    const tokenBody = calls[0]!.init?.body as URLSearchParams
    expect(tokenBody.get('grant_type')).toBe('authorization_code')
    expect(tokenBody.get('code')).toBe('auth-code')
    expect(tokenBody.get('client_id')).toBe('client')
    expect(tokenBody.get('client_secret')).toBe('secret')
    expect(tokenBody.get('redirect_uri')).toBe(config.redirectUri)
    expect(new Headers(calls[1]!.init?.headers).get('authorization')).toBe('Bearer access-token')
  })

  it('maps the name defensively', async () => {
    const cases: Array<[claims: Record<string, unknown>, expectedName: string, expectedEmail: string | null]> = [
      [{ nmec: 'up202012345', name: 'Ana Silva', email: 'ana@up.pt' }, 'Ana Silva', 'ana@up.pt'],
      [{ nmec: '202012345', given_name: 'Ana', family_name: 'Silva' }, 'Ana Silva', null],
      [{ nmec: 'up202012345' }, '202012345', null],
    ]

    for (const [claims, expectedName, expectedEmail] of cases) {
      const { provider } = createFetchStub({ userinfo: () => Response.json(claims) })

      expect(await provider.exchangeCodeForUser('auth-code')).toEqual({
        nmec: '202012345',
        name: expectedName,
        email: expectedEmail,
      })
    }
  })

  it('throws when the token endpoint refuses the code', async () => {
    const { provider } = createFetchStub({ token: () => new Response(null, { status: 500 }) })

    const error = await rejection(provider.exchangeCodeForUser('auth-code'))

    expect(error).toBeInstanceOf(OidcExchangeError)
    expect((error as Error).message).toBe('Sigarra token endpoint returned 500')
  })

  it('throws when the token response has no access token', async () => {
    const { provider } = createFetchStub({ token: () => Response.json({}) })

    const error = await rejection(provider.exchangeCodeForUser('auth-code'))

    expect(error).toBeInstanceOf(OidcExchangeError)
    expect((error as Error).message).toBe('Sigarra token response did not include an access_token')
  })

  it('throws when the userinfo endpoint fails', async () => {
    const { provider } = createFetchStub({ userinfo: () => new Response(null, { status: 503 }) })

    const error = await rejection(provider.exchangeCodeForUser('auth-code'))

    expect(error).toBeInstanceOf(OidcExchangeError)
    expect((error as Error).message).toBe('Sigarra userinfo endpoint returned 503')
  })

  it('throws when the userinfo has no usable nmec claim', async () => {
    for (const claims of [{}, { nmec: '' }, { nmec: 'up' }, { nmec: 42 }]) {
      const { provider } = createFetchStub({ userinfo: () => Response.json(claims) })

      const error = await rejection(provider.exchangeCodeForUser('auth-code'))

      expect(error).toBeInstanceOf(OidcExchangeError)
      expect((error as Error).message).toBe('Sigarra userinfo did not include an "nmec" claim')
    }
  })
})
