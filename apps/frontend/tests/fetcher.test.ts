import { afterEach, describe, expect, it, mock } from 'bun:test'

import { fetchJson } from '../src/api/fetcher'

const URL = 'http://localhost:3000/course_unit/enrollment/?page=1&page_size=10'
const realFetch = globalThis.fetch

const stubFetch = (impl: () => Promise<Response>) => {
  const fake = mock(impl)
  globalThis.fetch = fake as unknown as typeof fetch
  return fake
}

describe('fetchJson', () => {
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('returns the parsed body of a successful response and sends the session cookie', async () => {
    const fake = stubFetch(async () => Response.json({ enrollments: [], total_pages: 0 }))

    expect(await fetchJson(URL)).toEqual({ enrollments: [], total_pages: 0 })
    expect(fake).toHaveBeenCalledWith(URL, { credentials: 'include' })
  })

  // https://github.com/NIAEFEUP/tts/issues/1089: the admin fetchers resolved
  // `undefined` on failure, so SWR never set `error` and the loader spun forever
  it('regression #1089: rejects on a non-2xx response instead of resolving undefined', async () => {
    stubFetch(async () => new Response('Not Found', { status: 404, statusText: 'Not Found' }))

    await expect(fetchJson(URL)).rejects.toThrow('Request failed: 404 Not Found - Not Found')
  })

  it('regression #1089: rejects on a network failure instead of resolving undefined', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch')
    })

    await expect(fetchJson(URL)).rejects.toThrow('Failed to fetch')
  })
})
