import { describe, expect, it } from 'bun:test'

import { createApp } from '@/main'

// Cross-cutting guard: the frontend talks to this backend cross-origin in dev
// (`localhost:3100` → `localhost:3000`) with credentials, so these drive the
// real app through `createApp().handle(request)` — no listener, no database.
// Cross-cutting checks like this live under `tests/regression/`; tests for a
// single layer stay in that layer's folder.

const app = createApp()

const preflight = (origin: string) =>
  app.handle(
    new Request('http://localhost:3000/v1/auth/me', {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'content-type',
      },
    }),
  )

describe('frontend integration', () => {
  it('GET /health answers for the frontend readiness check', async () => {
    const response = await app.handle(new Request('http://localhost:3000/health'))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok' })
  })

  describe('regression #823', () => {
    // https://github.com/NIAEFEUP/tts/issues/823 — CORS must echo the frontend
    // origin and allow credentials, or every cross-origin dev request fails.
    it('CORS allows the frontend origin and permits credentials', async () => {
      const response = await preflight('http://localhost:3100')

      expect(response.status).toBe(204)
      expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:3100')
      expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    })

    it('CORS does not allow an unlisted origin', async () => {
      const response = await preflight('http://evil.example')

      expect(response.headers.get('access-control-allow-origin')).toBe(null)
    })
  })
})
