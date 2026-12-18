import { describe, expect, it } from 'bun:test'

import { createSigarraStudentPhotoSource } from '@/infrastructure/external/sigarra-student-photo'

const noopLog = { error: () => {} }

function createPhotoFetch(
  respond: (request: { url: URL; headers: Headers; logins: number }) => Response = () =>
    new Response(new Uint8Array([0xff, 0xd8]), { status: 200, headers: { 'Content-Type': 'image/png' } }),
) {
  let logins = 0
  const requests: Array<{ url: URL; headers: Headers }> = []

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
    const headers = new Headers(init?.headers)

    if (url.pathname.endsWith('/vld_validacao.validacao')) {
      logins++
      return new Response(null, {
        status: 200,
        headers: { 'Set-Cookie': `SI_SECURITY=secret-${logins}; Path=/` },
      })
    }

    requests.push({ url, headers })
    return respond({ url, headers, logins })
  }) as typeof fetch

  return { fetchImpl, requests, logins: () => logins }
}

describe('sigarra student photo source', () => {
  it('fetches the photo with the service-account session and returns JPEG bytes', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    const { fetchImpl, requests, logins } = createPhotoFetch(
      () => new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/png' } }),
    )
    const source = createSigarraStudentPhotoSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: noopLog,
    })

    const result = await source.fetchPhoto('202012345')

    expect(result.kind).toBe('ok')
    if (result.kind === 'ok') {
      expect(Array.from(result.photo.bytes)).toEqual(Array.from(bytes))
      expect(result.photo.contentType).toBe('image/jpeg')
    }
    expect(logins()).toBe(1)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url.searchParams.get('pct_cod')).toBe('202012345')
    expect(requests[0]!.headers.get('cookie')).toBe('SI_SECURITY=secret-1')
    expect(requests[0]!.headers.get('accept')).toBe('image/*')
    expect(requests[0]!.headers.get('user-agent')).toBeTruthy()
  })

  it('retries once after a 403 by signing in again', async () => {
    let photoRequests = 0
    const { fetchImpl, logins } = createPhotoFetch(() => {
      photoRequests++
      if (photoRequests === 1) return new Response(null, { status: 403 })
      return new Response(new Uint8Array([0xff, 0xd8]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      })
    })
    const source = createSigarraStudentPhotoSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: noopLog,
    })

    const result = await source.fetchPhoto('202012345')

    expect(result.kind).toBe('ok')
    expect(logins()).toBe(2)
    expect(photoRequests).toBe(2)
  })

  it('maps a Sigarra 404 to not-found', async () => {
    const { fetchImpl } = createPhotoFetch(() => new Response(null, { status: 404 }))
    const source = createSigarraStudentPhotoSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: noopLog,
    })

    expect(await source.fetchPhoto('202012345')).toEqual({ kind: 'not-found' })
  })

  it('accepts only status 200 as a successful photo', async () => {
    for (const status of [204, 206] as const) {
      const { fetchImpl } = createPhotoFetch(() =>
        status === 206
          ? new Response(new Uint8Array([0xff, 0xd8]), { status, headers: { 'Content-Type': 'image/jpeg' } })
          : new Response(null, { status }),
      )
      const source = createSigarraStudentPhotoSource({
        username: 'up202000001',
        password: 'secret',
        fetchImpl,
        log: noopLog,
      })

      expect(await source.fetchPhoto('202012345')).toEqual({ kind: 'unavailable' })
    }
  })

  it('maps a non-image success response to unavailable', async () => {
    const errors: string[] = []
    const { fetchImpl } = createPhotoFetch(
      () => new Response('<html>login</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    )
    const source = createSigarraStudentPhotoSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: { error: (message: unknown, ...rest: unknown[]) => errors.push([message, ...rest].join(' ')) },
    })

    expect(await source.fetchPhoto('202012345')).toEqual({ kind: 'unavailable' })
    expect(errors.some((line) => line.includes('not an image (text/html)'))).toBe(true)
  })

  it('maps an empty image response to unavailable', async () => {
    const { fetchImpl } = createPhotoFetch(
      () => new Response(null, { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
    )
    const source = createSigarraStudentPhotoSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: noopLog,
    })

    expect(await source.fetchPhoto('202012345')).toEqual({ kind: 'unavailable' })
  })

  it('maps upstream failures to unavailable and logs the cause', async () => {
    const errors: string[] = []
    const { fetchImpl } = createPhotoFetch(() => new Response(null, { status: 500 }))
    const source = createSigarraStudentPhotoSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: { error: (message: unknown, ...rest: unknown[]) => errors.push([message, ...rest].join(' ')) },
    })

    expect(await source.fetchPhoto('202012345')).toEqual({ kind: 'unavailable' })
    expect(errors.some((line) => line.includes('returned 500'))).toBe(true)
  })

  it('maps network errors to unavailable', async () => {
    const fetchImpl = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    const source = createSigarraStudentPhotoSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: noopLog,
    })

    expect(await source.fetchPhoto('202012345')).toEqual({ kind: 'unavailable' })
  })

  it('returns unavailable without fetching when the service account is missing', async () => {
    const { fetchImpl, requests } = createPhotoFetch()
    const source = createSigarraStudentPhotoSource({
      username: '',
      password: '',
      fetchImpl,
      log: noopLog,
    })

    expect(await source.fetchPhoto('202012345')).toEqual({ kind: 'unavailable' })
    expect(requests).toHaveLength(0)
  })
})
