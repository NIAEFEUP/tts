import { describe, expect, it } from 'bun:test'

import { createSigarraSession } from '@/infrastructure/external/sigarra-session'

describe('sigarra session', () => {
  it('does not throw away a freshly refreshed cookie when a late 403 arrives', async () => {
    let logins = 0
    let releaseLate403 = () => {}
    const late403Gate = new Promise<void>((resolve) => {
      releaseLate403 = resolve
    })

    const stub = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
      const cookie = new Headers(init?.headers).get('cookie')

      if (url.pathname.endsWith('/vld_validacao.validacao')) {
        logins++
        return new Response(null, {
          status: 200,
          headers: { 'Set-Cookie': `SI_SECURITY=secret-${logins}; Path=/` },
        })
      }

      if (cookie === 'SI_SECURITY=secret-1') {
        if (url.pathname === '/late') {
          await late403Gate
          return new Response(null, { status: 403 })
        }
        return new Response(null, { status: 403 })
      }

      return new Response('ok', { status: 200 })
    }) as typeof fetch

    const session = createSigarraSession({ username: 'up202000001', password: 'secret', fetchImpl: stub })

    const first = session.get(new URL('https://sigarra.up.pt/first'))
    const late = session.get(new URL('https://sigarra.up.pt/late'))

    await expect(first).resolves.toBeDefined()
    releaseLate403()
    await expect(late).resolves.toBeDefined()

    // One login for the first use, one for the expired session. The late 403
    // was sent with the old cookie, so it must not invalidate the new one.
    expect(logins).toBe(2)
  })

  it('uses the default accept header unless overridden per request', async () => {
    const accepts: Array<string | null> = []

    const stub = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)

      if (url.pathname.endsWith('/vld_validacao.validacao')) {
        return new Response(null, {
          status: 200,
          headers: { 'Set-Cookie': 'SI_SECURITY=secret; Path=/' },
        })
      }

      accepts.push(new Headers(init?.headers).get('accept'))
      return new Response('ok', { status: 200 })
    }) as typeof fetch

    const session = createSigarraSession({ username: 'up202000001', password: 'secret', fetchImpl: stub })

    await session.get(new URL('https://sigarra.up.pt/json'))
    await session.get(new URL('https://sigarra.up.pt/photo'), { accept: 'image/*' })

    expect(accepts).toEqual(['application/json', 'image/*'])
  })
})
