import { describe, expect, it } from 'bun:test'
import { ENV } from 'varlock/env'

import { createApp } from '@/main'
import { API_TAGS, type ApiTag } from '@/interface/openapi/tags'

// The OpenAPI plugin is only mounted outside production (see `main.ts`), so
// this drives the real app and asserts the generated document — the docs
// surface has no other coverage.

type Operation = {
  tags?: string[]
  summary?: string
  operationId?: string
  security?: unknown[]
  responses: Record<string, { content?: Record<string, { schema?: any }> }>
}

type Tag = {
  name: string
  description?: string
}

type Server = {
  url: string
  description?: string
}

type Spec = {
  tags?: Tag[]
  'x-tagGroups'?: Array<{ name: string; tags: string[] }>
  servers?: Server[]
  security?: unknown[]
  components: {
    schemas: Record<string, unknown>
    securitySchemes?: Record<string, unknown>
  }
  paths: Record<string, Record<string, Operation>>
}

type ListedOperation = {
  path: string
  method: string
  operation: Operation
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'])

const app = createApp()
const configuredPort = (ENV as unknown as { PORT: number }).PORT

async function readSpec(): Promise<Spec> {
  const response = await app.handle(new Request('http://localhost/openapi/json'))
  expect(response.status).toBe(200)
  return (await response.json()) as Spec
}

function listOperations(spec: Spec): ListedOperation[] {
  return Object.entries(spec.paths).flatMap(([path, pathItem]) =>
    Object.entries(pathItem)
      .filter(([method]) => HTTP_METHODS.has(method))
      .map(([method, operation]) => ({ path, method, operation })),
  )
}

// Every route the plugin should document, with the tag and summary it should
// carry: `[path, method, tag, summary]`.
const DOCUMENTED: Array<[string, string, string, string]> = [
  ['/health/', 'get', 'health', 'Health check'],
  ['/v1/auth/login', 'get', 'auth', 'Begin login'],
  ['/v1/auth/callback', 'get', 'auth', 'Complete login'],
  ['/v1/auth/me', 'get', 'auth', 'Current user'],
  ['/v1/users/me', 'get', 'me', 'Current user'],
  ['/v1/auth/dev-login', 'post', 'auth', 'Dev login'],
  ['/v1/auth/logout', 'post', 'auth', 'Log out'],
  ['/oidc-auth/authenticate/', 'get', 'auth-compat', 'Legacy login link'],
  ['/oidc-auth/logout/', 'post', 'auth-compat', 'Legacy logout'],
  ['/auth/info/', 'get', 'auth-compat', 'Legacy session info'],
  ['/sigarra_login/', 'post', 'auth-compat', 'Legacy dev login'],
]

// Operations that genuinely do not require a session cookie. Everything else
// inherits the document-level `sessionCookie` requirement.
const PUBLIC_OPERATIONS: Array<[string, string]> = [
  ['/', 'get'],
  ['/health/', 'get'],
  ['/v1/config/', 'get'],
  ['/v1/auth/login', 'get'],
  ['/v1/auth/callback', 'get'],
  ['/v1/auth/dev-login', 'post'],
  ['/v1/auth/logout', 'post'],
  ['/oidc-auth/authenticate/', 'get'],
  ['/oidc-auth/logout/', 'post'],
  ['/auth/info/', 'get'],
  ['/sigarra_login/', 'post'],
  ['/v1/exchanges/verify', 'post'],
]

const routeKey = (method: string, path: string) => `${method.toUpperCase()} ${path}`

const normalizePath = (path: string) => path.replace(/:([A-Za-z0-9_]+)/g, '{$1}')

describe('OpenAPI documentation', () => {
  it('tags and summarises every auth and health route', async () => {
    const spec = await readSpec()

    for (const [path, method, tag, summary] of DOCUMENTED) {
      const operation = spec.paths[path]?.[method]
      expect(operation).toBeDefined()
      expect(operation?.tags).toEqual([tag])
      expect(operation?.summary).toBe(summary)
    }
  })

  it('declares every tag once with a description and uses only declared tags', async () => {
    const spec = await readSpec()
    const declared = Object.keys(API_TAGS) as ApiTag[]

    expect(spec.tags?.map((tag) => tag.name)).toEqual(declared)
    for (const tag of spec.tags ?? []) {
      expect(tag.description?.trim()).toBeTruthy()
    }

    const declaredTags = new Set(declared)
    for (const { path, method, operation } of listOperations(spec)) {
      expect(operation.tags).toHaveLength(1)
      for (const tag of operation.tags ?? []) {
        expect(declaredTags.has(tag as ApiTag), `${tag} on ${method} ${path}`).toBe(true)
      }
    }
  })

  it('groups every declared tag exactly once', async () => {
    const spec = await readSpec()
    const groups = spec['x-tagGroups'] ?? []
    const grouped = groups.flatMap((group) => group.tags)

    expect(groups.length).toBeGreaterThan(0)
    expect(grouped.sort()).toEqual((Object.keys(API_TAGS) as ApiTag[]).sort())
    expect(new Set(grouped).size).toBe(grouped.length)
  })

  it('gives every operation a summary and a unique operationId', async () => {
    const spec = await readSpec()
    const operations = listOperations(spec)

    expect(operations.length).toBeGreaterThan(0)

    for (const { path, method, operation } of operations) {
      expect(operation.summary?.trim(), `${method} ${path} summary`).toBeTruthy()
      expect(operation.operationId?.trim(), `${method} ${path} operationId`).toBeTruthy()
    }

    const ids = operations.map(({ operation }) => operation.operationId)
    expect(new Set(ids).size, 'duplicate operationIds').toBe(ids.length)
  })

  it('declares cookie session security and overrides it only on public operations', async () => {
    const spec = await readSpec()

    expect(spec.components.securitySchemes?.sessionCookie).toEqual({
      type: 'apiKey',
      in: 'cookie',
      name: 'session',
    })
    expect(spec.security).toEqual([{ sessionCookie: [] }])

    const publicKeys = new Set(PUBLIC_OPERATIONS.map(([path, method]) => routeKey(method, path)))
    const overridden = listOperations(spec)
      .filter(({ operation }) => Array.isArray(operation.security) && operation.security.length === 0)
      .map(({ path, method }) => routeKey(method, path))
      .sort()

    expect(overridden).toEqual([...publicKeys].sort())

    for (const { path, method, operation } of listOperations(spec)) {
      if (publicKeys.has(routeKey(method, path))) continue
      expect(operation.security, `${method} ${path} should inherit global security`).toBeUndefined()
    }
  })

  it('documents every 4xx and 5xx failure with the shared error contract', async () => {
    const spec = await readSpec()

    for (const { path, method, operation } of listOperations(spec)) {
      for (const [status, response] of Object.entries(operation.responses ?? {})) {
        if (!status.startsWith('4') && !status.startsWith('5')) continue

        const schema = response.content?.['application/json']?.schema
        const isSharedError = schema?.$ref === '#/components/schemas/ApiError'
        const isExtendedError =
          schema?.type === 'object' &&
          schema.properties?.error?.type === 'string' &&
          schema.properties?.code?.type === 'string' &&
          Array.isArray(schema.required) &&
          schema.required.includes('error') &&
          schema.required.includes('code')

        expect(isSharedError || isExtendedError, `${method} ${path} ${status} error schema`).toBe(true)
      }
    }
  })

  it('declares only the local development server on the configured port', async () => {
    const spec = await readSpec()

    expect(spec.servers).toEqual([{ url: `http://localhost:${configuredPort}`, description: 'Development' }])
  })

  it('documents the root route', async () => {
    const spec = await readSpec()
    const operation = spec.paths['/']?.get

    expect(operation?.tags).toEqual(['health'])
    expect(operation?.summary).toBe('Service greeting')
    expect(operation?.operationId).toBe('getRoot')
    expect(operation?.security).toEqual([])
    expect(operation?.responses['200'].content?.['application/json']?.schema?.properties?.message).toMatchObject({
      type: 'string',
    })
  })

  it('matches every non-docs registered route', async () => {
    const spec = await readSpec()
    const documented = listOperations(spec)
      .map(({ path, method }) => routeKey(method, normalizePath(path)))
      .sort()

    const registered = app.routes
      .filter((route) => route.method !== 'OPTIONS' && route.path !== '/openapi' && !route.path.startsWith('/openapi/'))
      .map((route) => routeKey(route.method, normalizePath(route.path)))
      .sort()

    expect(documented).toEqual(registered)
  })

  it('requires a session for every operation not declared public', async () => {
    const spec = await readSpec()
    const publicKeys = new Set(PUBLIC_OPERATIONS.map(([path, method]) => routeKey(method, path)))
    const protectedOperations = listOperations(spec).filter(
      ({ path, method }) => !publicKeys.has(routeKey(method, path)),
    )

    expect(protectedOperations.length).toBeGreaterThan(0)

    for (const { path, method } of protectedOperations) {
      const target = path.replace(/\{[^}]+\}/g, '1')
      const hasBody = method === 'post' || method === 'put' || method === 'patch'
      const response = await app.handle(
        new Request(`http://localhost${target}`, {
          method: method.toUpperCase(),
          ...(hasBody
            ? {
                headers: { 'content-type': 'application/json' },
                body: '{}',
              }
            : {}),
        }),
      )

      // A new unauthenticated route that forgot its public flag lands here and
      // fails, instead of silently diverging from the documented allowlist.
      expect(response.status, `${method.toUpperCase()} ${path} anonymous`).toBe(401)
    }
  })

  it('references the shared ApiError model from error responses', async () => {
    const spec = await readSpec()

    expect(spec.components.schemas.ApiError).toBeDefined()
    const unauthorized = spec.paths['/v1/auth/dev-login'].post.responses['401']
    expect(unauthorized.content?.['application/json']?.schema?.$ref).toBe('#/components/schemas/ApiError')
  })

  it('documents a 401 ApiError for both current-user endpoints', async () => {
    const spec = await readSpec()

    for (const path of ['/v1/auth/me', '/v1/users/me']) {
      const unauthorized = spec.paths[path]?.get.responses['401']
      expect(unauthorized?.content?.['application/json']?.schema?.$ref).toBe('#/components/schemas/ApiError')
    }
  })

  it('describes 3xx redirects without a body', async () => {
    const spec = await readSpec()

    // Guards the sanitizer: `t.Void()` must not reach the client as the
    // plugin's invalid `content: { type: 'void' }`.
    expect(spec.paths['/v1/auth/login'].get.responses['302']).not.toHaveProperty('content')
    expect(spec.paths['/v1/auth/callback'].get.responses['302']).not.toHaveProperty('content')
    expect(spec.paths['/oidc-auth/authenticate/'].get.responses['302']).not.toHaveProperty('content')
  })

  it('documents the health body as the literal it returns', async () => {
    const spec = await readSpec()
    const schema = spec.paths['/health/'].get.responses['200'].content?.['application/json']?.schema

    expect(schema?.properties?.status).toMatchObject({ const: 'ok' })
  })
})
