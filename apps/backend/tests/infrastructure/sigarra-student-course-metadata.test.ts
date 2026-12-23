import { describe, expect, it } from 'bun:test'

import {
  createSigarraStudentCourseMetadataSource,
  parseStudentProfileCourses,
} from '@/infrastructure/external/sigarra-student-course-metadata'

const noopLog = { error: () => {} }

function createProfileFetch(
  respond: (request: { url: URL; headers: Headers; logins: number }) => Response = () =>
    Response.json({
      codigo: 'up202012345',
      cursos: [
        {
          fest_id: 123456,
          inst_sigla: 'FEUP',
          cur_nome: 'Licenciatura em Engenharia Informática e Computação',
        },
      ],
    }),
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

describe('sigarra student course metadata source', () => {
  it('reads the profile with the service-account session and parses the courses', async () => {
    const { fetchImpl, requests } = createProfileFetch()
    const source = createSigarraStudentCourseMetadataSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: noopLog,
    })

    expect(await source.fetchCourses('202012345')).toEqual({
      kind: 'ok',
      courses: [
        {
          festId: 123456,
          faculty: 'FEUP',
          courseName: 'Licenciatura em Engenharia Informática e Computação',
        },
      ],
    })

    expect(requests).toHaveLength(1)
    expect(requests[0]!.url.pathname).toBe('/feup/pt/mob_fest_geral.perfil')
    expect(requests[0]!.url.searchParams.get('pv_codigo')).toBe('202012345')
    expect(requests[0]!.headers.get('cookie')).toBe('SI_SECURITY=secret-1')
    expect(requests[0]!.headers.get('accept')).toBe('application/json')
  })

  it('retries once after a 403 by signing in again', async () => {
    let profileRequests = 0
    const { fetchImpl, logins } = createProfileFetch(() => {
      profileRequests++
      if (profileRequests === 1) return new Response(null, { status: 403 })
      return Response.json({ cursos: [] })
    })
    const source = createSigarraStudentCourseMetadataSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: noopLog,
    })

    expect(await source.fetchCourses('202012345')).toEqual({ kind: 'ok', courses: [] })
    expect(logins()).toBe(2)
    expect(profileRequests).toBe(2)
  })

  it('maps a non-200 profile to unavailable', async () => {
    const { fetchImpl } = createProfileFetch(() => new Response(null, { status: 500 }))
    const source = createSigarraStudentCourseMetadataSource({
      username: 'up202000001',
      password: 'secret',
      fetchImpl,
      log: noopLog,
    })

    expect(await source.fetchCourses('202012345')).toEqual({ kind: 'unavailable' })
  })

  it('maps a malformed or non-JSON payload to unavailable without throwing', async () => {
    const payloads: Array<Response> = [
      new Response('<html>login</html>', { status: 200 }),
      Response.json({}),
      Response.json({ cursos: [{ fest_id: 'abc', inst_sigla: 'FEUP', cur_nome: 'L.EIC' }] }),
      Response.json({ cursos: [{ fest_id: 0, inst_sigla: 'FEUP', cur_nome: 'L.EIC' }] }),
      Response.json({ cursos: [{ fest_id: -1, inst_sigla: 'FEUP', cur_nome: 'L.EIC' }] }),
      Response.json({ cursos: [{ fest_id: null, inst_sigla: 'FEUP', cur_nome: 'L.EIC' }] }),
      Response.json({ cursos: [{ fest_id: 123, inst_sigla: '', cur_nome: 'L.EIC' }] }),
      Response.json({ cursos: [{ fest_id: 123, inst_sigla: 'FEUP', cur_nome: '   ' }] }),
    ]

    for (const body of payloads) {
      const { fetchImpl } = createProfileFetch(() => body)
      const source = createSigarraStudentCourseMetadataSource({
        username: 'up202000001',
        password: 'secret',
        fetchImpl,
        log: noopLog,
      })

      expect(await source.fetchCourses('202012345')).toEqual({ kind: 'unavailable' })
    }
  })

  it('accepts numeric text for fest_id and trims parsed course fields', () => {
    expect(
      parseStudentProfileCourses({
        cursos: [{ fest_id: ' 42 ', inst_sigla: ' FEUP ', cur_nome: ' Mestrado em Engenharia de Software ' }],
      }),
    ).toEqual([{ festId: 42, faculty: 'FEUP', courseName: 'Mestrado em Engenharia de Software' }])
  })
})
