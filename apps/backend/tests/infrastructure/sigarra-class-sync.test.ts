import { describe, expect, it } from 'bun:test'

import {
  createSigarraClassSync,
  parseOccurrenceSchedule,
  syncWeekFor,
} from '@/infrastructure/external/sigarra-class-sync'

type RawLesson = Record<string, unknown>

const rawLesson = (overrides: RawLesson = {}): RawLesson => ({
  dia: 6,
  hora_inicio: 50400, // 14:00
  ucurr_sigla: 'LES',
  ocorrencia_id: 587177,
  tipo: 'PL',
  aula_id: 11318627,
  aula_duracao: 3, // hours
  sala_sigla: 'B223',
  salas: [{ espaco_id: 73172, espaco_nome: 'B223' }],
  doc_sigla: 'JAMG',
  docentes: [{ doc_codigo: '745482', doc_nome: 'Jorge Augusto Melegati Gonçalves' }],
  turma_sigla: '1MESW02',
  turmas: [{ turma_id: 216294, turma_sigla: '1MESW02' }],
  periodo: 2,
  ...overrides,
})

/** A `fetch` stub for the service-account login and the weekly schedule read. */
function createSigarraFetch(response: unknown, status = 0) {
  const requests: Array<{ url: URL; cookie: string | null }> = []
  let logins = 0

  const stub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
    const headers = new Headers(init?.headers)

    if (url.pathname.endsWith('/vld_validacao.validacao')) {
      logins++
      return new Response(null, {
        status: 200,
        headers: { 'Set-Cookie': `SI_SECURITY=secret-${logins}; Path=/` },
      })
    }

    requests.push({ url, cookie: headers.get('cookie') })
    return status ? new Response(null, { status }) : Response.json(response)
  }) as typeof fetch

  return { stub, requests, logins: () => logins }
}

describe('sigarra class sync', () => {
  it('picks one fixed representative week per semester', () => {
    expect(syncWeekFor(2026, 1)).toEqual({ start: '20261116', end: '20261122' })
    expect(syncWeekFor(2026, 2)).toEqual({ start: '20270413', end: '20270419' })
  })

  it('maps Sigarra days, seconds and hours onto the local model', () => {
    const schedule = parseOccurrenceSchedule({ horario: [rawLesson()] }, 587177)

    expect(schedule).toEqual({
      lessons: [
        {
          id: 11318627,
          lessonType: 'PL',
          dayOfWeek: 5,
          startMinute: 840,
          durationMin: 180,
          location: 'B223',
          classNames: ['1MESW02'],
          professors: [{ id: 745482, acronym: 'JAMG', name: 'Jorge Augusto Melegati Gonçalves' }],
        },
      ],
    })
  })

  it('keeps 1 = Sunday … 7 = Saturday as 0 = Sunday … 6 = Saturday', () => {
    const lessons = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({ dia: 1, aula_id: 1 }),
          rawLesson({ dia: 2, aula_id: 2 }),
          rawLesson({ dia: 7, aula_id: 3 }),
        ],
      },
      587177,
    ).lessons

    expect(lessons.map((lesson) => lesson.dayOfWeek)).toEqual([0, 1, 6])
  })

  it('drops lessons from another occurrence and falls back to a composed turma_sigla', () => {
    const schedule = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({ ocorrencia_id: 999, aula_id: 1 }),
          rawLesson({ aula_id: 2, turmas: [], turma_sigla: '1MESW01+1MESW02' }),
        ],
      },
      587177,
    )

    expect(schedule.lessons.map((lesson) => lesson.id)).toEqual([2])
    expect(schedule.lessons[0]!.classNames).toEqual(['1MESW01', '1MESW02'])
  })

  it('falls back to the room name and tolerates missing professors', () => {
    const lesson = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({
            sala_sigla: '',
            salas: [{ espaco_id: 1, espaco_nome: 'B117' }],
            doc_sigla: '',
            docentes: [{ doc_codigo: 'not-a-number', doc_nome: 'Nobody' }],
          }),
        ],
      },
      587177,
    ).lessons[0]!

    expect(lesson.location).toBe('B117')
    expect(lesson.professors).toEqual([])
  })

  it('leaves the acronym null when a composed lesson cannot map it reliably', () => {
    const lesson = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({
            doc_sigla: 'JAMG+NHF',
            docentes: [
              { doc_codigo: '745482', doc_nome: 'Jorge Augusto Melegati Gonçalves' },
              { doc_codigo: '407447', doc_nome: 'Nuno Honório Rodrigues Flores' },
            ],
          }),
        ],
      },
      587177,
    ).lessons[0]!

    // The order of `doc_sigla` does not reliably match `docentes`; a solo
    // lesson elsewhere supplies the real acronym.
    expect(lesson.professors).toEqual([
      { id: 745482, acronym: null, name: 'Jorge Augusto Melegati Gonçalves' },
      { id: 407447, acronym: null, name: 'Nuno Honório Rodrigues Flores' },
    ])
  })

  it('rejects malformed payloads instead of silently dropping a lesson', () => {
    const parse = (body: unknown) => () => parseOccurrenceSchedule(body, 587177)

    expect(parse({})).toThrow('horario')
    expect(parse({ horario: [{ ...rawLesson(), aula_id: null }] })).toThrow('aula_id')
    expect(parse({ horario: [{ ...rawLesson(), tipo: ' ' }] })).toThrow('lesson type')
    expect(parse({ horario: [{ ...rawLesson(), dia: 8 }] })).toThrow('dia')
    expect(parse({ horario: [{ ...rawLesson(), hora_inicio: -1 }] })).toThrow('hora_inicio')
    expect(parse({ horario: [{ ...rawLesson(), aula_duracao: 0 }] })).toThrow('aula_duracao')
    expect(parse({ horario: [{ ...rawLesson(), turmas: [], turma_sigla: '' }] })).toThrow('any class')
  })

  it('collapses duplicate entries for the same weekly lesson onto the smallest aula_id', () => {
    const schedule = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({ aula_id: 11318627 }),
          rawLesson({ aula_id: 11318620 }),
          rawLesson({ aula_id: 11318700, tipo: 'T', turma_sigla: '1MESW01', turmas: [{ turma_sigla: '1MESW01' }] }),
        ],
      },
      587177,
    )

    expect(schedule.lessons).toHaveLength(2)
    expect(schedule.lessons[0]!.id).toBe(11318620)
    expect(schedule.lessons[0]!.lessonType).toBe('PL')
    expect(schedule.lessons[1]!.lessonType).toBe('T')
  })

  it('reads the representative week and merges nothing else', async () => {
    const { stub, requests, logins } = createSigarraFetch({ horario: [rawLesson()] })
    const source = createSigarraClassSync({ username: 'up202000001', password: 'secret', fetch: stub })

    const schedule = await source.fetchSchedule({ id: 587177, year: 2026, courseId: 10861, semester: 1 })

    expect(logins()).toBe(1)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url.searchParams.get('pv_ocorrencia_id')).toBe('587177')
    expect(requests[0]!.url.searchParams.get('pv_semana_ini')).toBe('20261116')
    expect(requests[0]!.url.searchParams.get('pv_semana_fim')).toBe('20261122')
    expect(requests[0]!.cookie).toBe('SI_SECURITY=secret-1')
    expect(schedule.lessons).toHaveLength(1)
  })

  it('stops the occurrence when Sigarra answers a non-OK status', async () => {
    const { stub } = createSigarraFetch({ horario: [] }, 500)
    const source = createSigarraClassSync({ username: 'up202000001', password: 'secret', fetch: stub })

    await expect(source.fetchSchedule({ id: 587177, year: 2026, courseId: 10861, semester: 1 })).rejects.toThrow(
      'occurrence 587177 returned 500',
    )
  })
})
