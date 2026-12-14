import { describe, expect, it } from 'bun:test'

import {
  createSigarraClassSync,
  mergeOccurrenceSchedules,
  parseOccurrenceSchedule,
  syncWeeksFor,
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
function createSigarraFetch(response: unknown | ((url: URL) => unknown), status = 0) {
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
    if (status) return new Response(null, { status })
    return Response.json(typeof response === 'function' ? (response as (url: URL) => unknown)(url) : response)
  }) as typeof fetch

  return { stub, requests, logins: () => logins }
}

describe('sigarra class sync', () => {
  it('picks two fixed representative weeks per semester', () => {
    expect(syncWeeksFor(2026, 1)).toEqual([
      { start: '20261006', end: '20261012' },
      { start: '20261117', end: '20261123' },
    ])
    expect(syncWeeksFor(2026, 2)).toEqual([
      { start: '20270308', end: '20270314' },
      { start: '20270419', end: '20270425' },
    ])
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

  it('merges lessons that appear in only one of the sampled weeks', () => {
    const merged = mergeOccurrenceSchedules([
      parseOccurrenceSchedule({ horario: [rawLesson({ aula_id: 1 })] }, 587177),
      parseOccurrenceSchedule({ horario: [rawLesson({ aula_id: 1 }), rawLesson({ aula_id: 2, tipo: 'T' })] }, 587177),
    ])

    expect(merged.lessons.map((lesson) => lesson.id)).toEqual([1, 2])
  })

  it('prefers the later sample when a class schedule changes, keeping part-term classes', () => {
    const early = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({ aula_id: 1, aula_duracao: 1, turma_sigla: '1MESW01', turmas: [{ turma_sigla: '1MESW01' }] }),
          rawLesson({
            aula_id: 2,
            hora_inicio: 54000, // 15:00
            aula_duracao: 2,
            turma_sigla: '1MESW01',
            turmas: [{ turma_sigla: '1MESW01' }],
          }),
          // A class that only exists in the early sample (part-term/ended).
          rawLesson({ aula_id: 3, turma_sigla: '1MESW99', turmas: [{ turma_sigla: '1MESW99' }] }),
        ],
      },
      587177,
    )
    const late = parseOccurrenceSchedule(
      {
        horario: [
          // The two PL lessons were merged into one longer lesson.
          rawLesson({ aula_id: 4, aula_duracao: 3, turma_sigla: '1MESW01', turmas: [{ turma_sigla: '1MESW01' }] }),
        ],
      },
      587177,
    )

    const merged = mergeOccurrenceSchedules([early, late])

    // The persisting class keeps only the later (merged) lesson; the class
    // that disappeared from the later sample is kept as part-term.
    expect(merged.lessons.map((lesson) => lesson.id)).toEqual([3, 4])
  })

  it('splits a composed lesson when only one of its classes moved later', () => {
    const early = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({
            aula_id: 1,
            turma_sigla: '1MESW01',
            turmas: [{ turma_sigla: '1MESW01' }, { turma_sigla: '1MESW02' }],
          }),
        ],
      },
      587177,
    )
    const late = parseOccurrenceSchedule(
      { horario: [rawLesson({ aula_id: 2, turma_sigla: '1MESW01', turmas: [{ turma_sigla: '1MESW01' }] })] },
      587177,
    )

    const merged = mergeOccurrenceSchedules([early, late])

    expect(merged.lessons.find((lesson) => lesson.id === 1)?.classNames).toEqual(['1MESW02'])
    expect(merged.lessons.find((lesson) => lesson.id === 2)?.classNames).toEqual(['1MESW01'])
  })

  it('keeps a part-term lesson of a class that still appears later with another type', () => {
    const early = parseOccurrenceSchedule(
      {
        horario: [
          // Full-semester T lesson, replaced by a moved one in the later sample.
          rawLesson({
            aula_id: 1,
            tipo: 'T',
            dia: 2,
            hora_inicio: 36000, // 10:00
            aula_duracao: 2,
            turma_sigla: '1MESW01',
            turmas: [{ turma_sigla: '1MESW01' }],
          }),
          // First-half-only PL lesson: the late week no longer has it.
          rawLesson({
            aula_id: 2,
            tipo: 'PL',
            dia: 4,
            hora_inicio: 50400, // 14:00
            aula_duracao: 2,
            turma_sigla: '1MESW01',
            turmas: [{ turma_sigla: '1MESW01' }],
          }),
        ],
      },
      587177,
    )
    const late = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({
            aula_id: 3,
            tipo: 'T',
            dia: 2,
            hora_inicio: 39600, // 11:00
            aula_duracao: 2,
            turma_sigla: '1MESW01',
            turmas: [{ turma_sigla: '1MESW01' }],
          }),
        ],
      },
      587177,
    )

    const merged = mergeOccurrenceSchedules([early, late])

    // The moved T supersedes the early T, but the missing PL is part-term and stays.
    expect(merged.lessons.map((lesson) => [lesson.id, lesson.lessonType])).toEqual([
      [3, 'T'],
      [2, 'PL'],
    ])
  })

  it('merges the remaining classes into the later lesson when a split shares its aula_id', () => {
    const early = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({
            aula_id: 1,
            aula_duracao: 2,
            turma_sigla: '1MESW01',
            turmas: [{ turma_sigla: '1MESW01' }, { turma_sigla: '1MESW02' }],
          }),
        ],
      },
      587177,
    )
    const late = parseOccurrenceSchedule(
      {
        horario: [
          rawLesson({
            aula_id: 1,
            aula_duracao: 3,
            turma_sigla: '1MESW01',
            turmas: [{ turma_sigla: '1MESW01' }],
          }),
        ],
      },
      587177,
    )

    const merged = mergeOccurrenceSchedules([early, late])

    expect(merged.lessons).toHaveLength(1)
    const lesson = merged.lessons[0]!
    expect(lesson.id).toBe(1)
    expect(lesson.durationMin).toBe(180)
    expect([...lesson.classNames].sort()).toEqual(['1MESW01', '1MESW02'])
  })

  it('reads both representative weeks and merges them', async () => {
    const { stub, requests, logins } = createSigarraFetch((url: URL) =>
      url.searchParams.get('pv_semana_ini') === '20261006'
        ? {
            horario: [rawLesson({ aula_id: 1, turma_sigla: '1MESW99', turmas: [{ turma_sigla: '1MESW99' }] })],
          }
        : { horario: [rawLesson({ aula_id: 2, tipo: 'T' })] },
    )
    const source = createSigarraClassSync({ username: 'up202000001', password: 'secret', fetch: stub })

    const schedule = await source.fetchSchedule({ id: 587177, year: 2026, courseId: 10861, semester: 1 })

    expect(logins()).toBe(1)
    expect(requests).toHaveLength(2)
    expect(requests.map((request) => request.url.searchParams.get('pv_semana_ini'))).toEqual(['20261006', '20261117'])
    expect(requests.map((request) => request.url.searchParams.get('pv_semana_fim'))).toEqual(['20261012', '20261123'])
    for (const request of requests) {
      expect(request.url.searchParams.get('pv_ocorrencia_id')).toBe('587177')
      expect(request.cookie).toBe('SI_SECURITY=secret-1')
    }
    expect(schedule.lessons.map((lesson) => lesson.id)).toEqual([1, 2])
  })

  it('stops the occurrence when either sampled week fails', async () => {
    const stub = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
      if (url.pathname.endsWith('/vld_validacao.validacao')) {
        return new Response(null, {
          status: 200,
          headers: { 'Set-Cookie': 'SI_SECURITY=secret; Path=/' },
        })
      }
      if (url.searchParams.get('pv_semana_ini') === '20261117') return new Response(null, { status: 500 })
      return Response.json({ horario: [rawLesson()] })
    }) as typeof fetch
    const source = createSigarraClassSync({ username: 'up202000001', password: 'secret', fetch: stub })

    await expect(source.fetchSchedule({ id: 587177, year: 2026, courseId: 10861, semester: 1 })).rejects.toThrow(
      '(week 20261117) returned 500',
    )
  })

  it('stops the occurrence when Sigarra answers a non-OK status', async () => {
    const { stub } = createSigarraFetch({ horario: [] }, 500)
    const source = createSigarraClassSync({ username: 'up202000001', password: 'secret', fetch: stub })

    await expect(source.fetchSchedule({ id: 587177, year: 2026, courseId: 10861, semester: 1 })).rejects.toThrow(
      'occurrence 587177',
    )
  })
})
