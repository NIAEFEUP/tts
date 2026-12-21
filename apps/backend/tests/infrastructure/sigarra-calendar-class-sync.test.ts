import { describe, expect, it } from 'bun:test'

import {
  calendarEventsUrl,
  createSigarraCalendarClassSync,
  parseCalendarOccurrenceSchedule,
} from '@/infrastructure/external/sigarra-calendar-class-sync'

import { expectRejects } from '../support/promise-assertions'

const rawEvent = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 187574,
  name: 'FLUP_A_ARQPHE_187574',
  start: '2026-09-17T15:00:00',
  end: '2026-09-17T16:00:00',
  hour_start: '15:00:00',
  hour_end: '16:00:00',
  first_date: '2026-09-17',
  last_date: '2026-12-17',
  week_days: ['Quinta-feira'],
  week_count: 14,
  ucs: [{ id: 52445, acronym: 'ARQPHE', name: 'Arquologia', sigarra_id: 584060 }],
  classes: [{ id: 35482, acronym: '1ARQU01', name: '1ARQU01', sigarra_id: 149848 }],
  persons: [
    {
      id: 15336,
      acronym: 'ACMA',
      name: '553835 - Andreia Catarina Magalhães Arezes',
      sigarra_id: 1274650,
      sigarra_url: 'https://sigarra.up.pt/flup/func_geral.FormView?p_codigo=553835',
    },
  ],
  rooms: [{ id: 7019, acronym: '106', name: 'G106', sigarra_id: 68445 }],
  typology: { acronym: 'TP', name: 'TP - Teórico-Práticas' },
  state: { code: 'P', name: 'Publicado' },
  ...overrides,
})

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

describe('sigarra calendar class sync', () => {
  it('builds the faculty-aware calendar URL with the semester period set', () => {
    const first = calendarEventsUrl({ id: 584060, year: 2026, semester: 1, faculty: 'flup' })
    expect(first.origin).toBe('https://sigarra.up.pt')
    expect(first.pathname).toBe('/calendarios-api/api/v1/events/flup/uc/584060/')
    expect([...first.searchParams.getAll('period')]).toEqual(['1', '2', '4', '5', '8'])
    expect(first.searchParams.get('academic_year')).toBe('2026')

    const second = calendarEventsUrl({ id: 584065, year: 2026, semester: 2, faculty: 'flup' })
    expect([...second.searchParams.getAll('period')]).toEqual(['1', '3', '6', '7', '8'])
  })

  it('maps a calendar event onto the weekly schedule model', () => {
    const schedule = parseCalendarOccurrenceSchedule({ data: [rawEvent()] }, 584060)

    expect(schedule).toEqual({
      lessons: [
        {
          id: 187574,
          lessonType: 'TP',
          dayOfWeek: 4,
          startMinute: 900,
          durationMin: 60,
          location: 'G106',
          classNames: ['1ARQU01'],
          professors: [
            {
              id: 553835,
              acronym: 'ACMA',
              name: 'Andreia Catarina Magalhães Arezes',
            },
          ],
        },
      ],
    })
  })

  it('collapses repeated weekly rows and keeps distinct event ids', () => {
    const schedule = parseCalendarOccurrenceSchedule(
      {
        data: [
          rawEvent({ start: '2026-09-17T15:00:00', end: '2026-09-17T16:00:00' }),
          rawEvent({ start: '2026-09-24T15:00:00', end: '2026-09-24T16:00:00' }),
          rawEvent({
            id: 187581,
            start: '2026-09-16T15:00:00',
            end: '2026-09-16T16:30:00',
            hour_start: '15:00:00',
            hour_end: '16:30:00',
            rooms: [{ name: 'G102' }],
          }),
        ],
      },
      584060,
    )

    expect(schedule.lessons.map((lesson) => lesson.id)).toEqual([187581, 187574])
    expect(schedule.lessons.map((lesson) => lesson.durationMin)).toEqual([90, 60])
  })

  it('skips unpublished events', () => {
    const schedule = parseCalendarOccurrenceSchedule(
      {
        data: [
          rawEvent({ id: 1, state: { code: 'C', name: 'Cancelado' } }),
          rawEvent({ id: 2, state: { code: 'P', name: 'Publicado' } }),
        ],
      },
      584060,
    )

    expect(schedule.lessons.map((lesson) => lesson.id)).toEqual([2])
  })

  it('skips unpublished events before validating their course units', () => {
    const schedule = parseCalendarOccurrenceSchedule(
      {
        data: [
          rawEvent({ id: 1, state: { code: 'C', name: 'Cancelado' }, ucs: [] }),
          rawEvent({ id: 2, state: { code: 'P', name: 'Publicado' } }),
        ],
      },
      584060,
    )

    expect(schedule.lessons.map((lesson) => lesson.id)).toEqual([2])
  })

  it('keeps distinct event ids even when their type, time and classes match', () => {
    const schedule = parseCalendarOccurrenceSchedule(
      {
        data: [rawEvent({ id: 10, rooms: [{ name: 'ROOM-A' }] }), rawEvent({ id: 11, rooms: [{ name: 'ROOM-B' }] })],
      },
      584060,
    )

    expect(schedule.lessons.map((lesson) => ({ id: lesson.id, location: lesson.location }))).toEqual([
      { id: 10, location: 'ROOM-A' },
      { id: 11, location: 'ROOM-B' },
    ])
  })

  it('keeps simultaneous lessons for the same class and type when their date ranges overlap', () => {
    const schedule = parseCalendarOccurrenceSchedule(
      {
        data: [
          rawEvent({
            id: 20,
            start: '2026-09-17T09:30:00',
            end: '2026-09-17T10:30:00',
            hour_start: '09:30:00',
            hour_end: '10:30:00',
            rooms: [{ name: 'B017' }],
          }),
          rawEvent({
            id: 21,
            start: '2026-09-17T10:30:00',
            end: '2026-09-17T12:30:00',
            hour_start: '10:30:00',
            hour_end: '12:30:00',
            rooms: [{ name: 'B115' }],
          }),
        ],
      },
      584060,
    )

    expect(schedule.lessons.map((lesson) => lesson.id)).toEqual([20, 21])
  })

  it('keeps overlapping events that only share an endpoint day', () => {
    const schedule = parseCalendarOccurrenceSchedule(
      {
        data: [
          rawEvent({
            id: 22,
            start: '2026-09-17T09:00:00',
            end: '2026-09-17T10:00:00',
            hour_start: '09:00:00',
            hour_end: '10:00:00',
            first_date: '2026-09-17',
            last_date: '2026-10-01',
            rooms: [{ name: 'B017' }],
          }),
          rawEvent({
            id: 23,
            start: '2026-10-01T11:00:00',
            end: '2026-10-01T12:00:00',
            hour_start: '11:00:00',
            hour_end: '12:00:00',
            first_date: '2026-10-01',
            last_date: '2026-12-17',
            rooms: [{ name: 'B115' }],
          }),
        ],
      },
      584060,
    )

    expect(schedule.lessons.map((lesson) => lesson.id)).toEqual([22, 23])
  })

  // https://github.com/NIAEFEUP/tts/issues/1083
  describe('regression #1083', () => {
    it('drops earlier events superseded by a later event for the same class and lesson type', () => {
      const schedule = parseCalendarOccurrenceSchedule(
        {
          data: [
            rawEvent({
              id: 183207,
              start: '2026-09-16T14:00:00',
              end: '2026-09-16T17:00:00',
              hour_start: '14:00:00',
              hour_end: '17:00:00',
              first_date: '2026-09-16',
              last_date: '2026-09-23',
              rooms: [{ name: 'B223' }],
            }),
            rawEvent({
              id: 191236,
              start: '2026-09-28T15:00:00',
              end: '2026-09-28T18:00:00',
              hour_start: '15:00:00',
              hour_end: '18:00:00',
              first_date: '2026-09-28',
              last_date: '2026-10-05',
              rooms: [{ name: 'B115' }],
            }),
            rawEvent({
              id: 191799,
              start: '2026-10-12T15:00:00',
              end: '2026-10-12T18:00:00',
              hour_start: '15:00:00',
              hour_end: '18:00:00',
              first_date: '2026-10-12',
              last_date: '2026-12-14',
              rooms: [{ name: 'B342' }],
            }),
          ],
        },
        584060,
      )

      expect(
        schedule.lessons.map((lesson) => ({ id: lesson.id, day: lesson.dayOfWeek, room: lesson.location })),
      ).toEqual([{ id: 191799, day: 1, room: 'B342' }])
    })

    it('lets a longer event supersede a one-day event that shares its first day', () => {
      const schedule = parseCalendarOccurrenceSchedule(
        {
          data: [
            rawEvent({
              id: 184181,
              classes: [{ name: '1MEIC06' }],
              start: '2026-09-22T08:30:00',
              end: '2026-09-22T10:30:00',
              hour_start: '08:30:00',
              hour_end: '10:30:00',
              first_date: '2026-09-22',
              last_date: '2026-09-22',
              rooms: [{ name: 'B303' }],
            }),
            rawEvent({
              id: 191015,
              classes: [{ name: '1MEIC06' }],
              start: '2026-09-22T08:30:00',
              end: '2026-09-22T10:30:00',
              hour_start: '08:30:00',
              hour_end: '10:30:00',
              first_date: '2026-09-22',
              last_date: '2026-12-15',
              rooms: [{ name: 'B201' }],
            }),
          ],
        },
        584060,
      )

      expect(schedule.lessons.map((lesson) => ({ id: lesson.id, room: lesson.location }))).toEqual([
        { id: 191015, room: 'B201' },
      ])
    })

    it('removes only the superseded class from a shared earlier event', () => {
      const schedule = parseCalendarOccurrenceSchedule(
        {
          data: [
            rawEvent({
              id: 30,
              classes: [{ name: '1MESW01' }, { name: '1MESW02' }],
              start: '2026-09-18T14:00:00',
              end: '2026-09-18T15:00:00',
              hour_start: '14:00:00',
              hour_end: '15:00:00',
              first_date: '2026-09-18',
              last_date: '2026-10-09',
            }),
            rawEvent({
              id: 31,
              classes: [{ name: '1MESW01' }],
              start: '2026-10-16T14:00:00',
              end: '2026-10-16T17:00:00',
              hour_start: '14:00:00',
              hour_end: '17:00:00',
              first_date: '2026-10-16',
              last_date: '2026-12-18',
            }),
          ],
        },
        584060,
      )

      expect(
        schedule.lessons.map((lesson) => ({ id: lesson.id, classes: lesson.classNames })).sort((a, b) => a.id - b.id),
      ).toEqual([
        { id: 30, classes: ['1MESW02'] },
        { id: 31, classes: ['1MESW01'] },
      ])
    })
  })

  it('keeps an event listing multiple occurrences for each of them', () => {
    const event = rawEvent({ id: 4, ucs: [{ sigarra_id: 584060 }, { sigarra_id: 584061 }] })

    expect(parseCalendarOccurrenceSchedule({ data: [event] }, 584060).lessons).toHaveLength(1)
    expect(parseCalendarOccurrenceSchedule({ data: [event] }, 584061).lessons).toHaveLength(1)
  })

  it('keeps the latest row by start date regardless of response order', () => {
    const schedule = parseCalendarOccurrenceSchedule(
      {
        data: [
          rawEvent({
            id: 5,
            start: '2026-12-17T15:00:00',
            end: '2026-12-17T16:00:00',
            rooms: [{ name: 'LATEST' }],
          }),
          rawEvent({
            id: 5,
            start: '2026-09-17T15:00:00',
            end: '2026-09-17T16:00:00',
            rooms: [{ name: 'EARLIER' }],
          }),
        ],
      },
      584060,
    )

    expect(schedule.lessons[0]!.location).toBe('LATEST')
  })

  it('filters events belonging to another occurrence', () => {
    const schedule = parseCalendarOccurrenceSchedule(
      {
        data: [rawEvent({ id: 1, ucs: [{ sigarra_id: 999 }] }), rawEvent({ id: 2, ucs: [{ sigarra_id: 584060 }] })],
      },
      584060,
    )

    expect(schedule.lessons.map((lesson) => lesson.id)).toEqual([2])
  })

  it('handles multiple classes and professors and falls back to room acronym', () => {
    const lesson = parseCalendarOccurrenceSchedule(
      {
        data: [
          rawEvent({
            id: 3,
            classes: [{ name: '1LEIC01' }, { acronym: '1LEIC02' }],
            persons: [
              {
                id: 1,
                acronym: 'ABC',
                name: '123 - Ana',
                sigarra_url: 'https://sigarra.up.pt/feup/func_geral.FormView?p_codigo=123',
              },
              { id: 2, acronym: 'DEF', name: '456 - Bruno' },
              { id: 3, name: 'not-a-professor' },
            ],
            rooms: [{ acronym: 'B101' }],
          }),
        ],
      },
      584060,
    ).lessons[0]!

    expect(lesson.classNames).toEqual(['1LEIC01', '1LEIC02'])
    expect(lesson.location).toBe('B101')
    expect(lesson.professors).toEqual([
      { id: 123, acronym: 'ABC', name: 'Ana' },
      { id: 456, acronym: 'DEF', name: 'Bruno' },
    ])
  })

  it('rejects malformed payloads instead of silently dropping lessons', () => {
    const parse = (body: unknown) => () => parseCalendarOccurrenceSchedule(body, 584060)

    expect(parse({})).toThrow('no data array')
    expect(parse({ data: [rawEvent({ id: 0 })] })).toThrow('no usable id')
    expect(parse({ data: [rawEvent({ typology: {} })] })).toThrow('no typology')
    expect(parse({ data: [rawEvent({ hour_start: '25:00:00', start: '2026-09-17Tnot-a-time' })] })).toThrow(
      'invalid start time',
    )
    expect(parse({ data: [rawEvent({ hour_end: '14:00:00' })] })).toThrow('invalid end time')
    expect(parse({ data: [rawEvent({ start: 'not-a-date' })] })).toThrow('invalid start date')
    expect(parse({ data: [rawEvent({ first_date: 'not-a-date' })] })).toThrow('invalid first date')
    expect(parse({ data: [rawEvent({ last_date: 'not-a-date' })] })).toThrow('invalid last date')
    expect(parse({ data: [rawEvent({ first_date: '2026-12-18', last_date: '2026-12-17' })] })).toThrow(
      'invalid date range',
    )
    expect(parse({ data: [rawEvent({ classes: [] })] })).toThrow('not attached to any class')
    expect(parse({ data: [rawEvent({ classes: [{ name: 'A' }, {}] })] })).toThrow('without a name')
    expect(parse({ data: [rawEvent({ state: null })] })).toThrow('no valid publication state')
    expect(parse({ data: [rawEvent({ state: {} })] })).toThrow('no valid publication state')
    expect(parse({ data: [rawEvent({ state: { code: 123 } })] })).toThrow('no valid publication state')
    expect(parse({ data: [rawEvent({ ucs: [] })] })).toThrow('no course units')
    expect(parse({ data: [rawEvent({ ucs: undefined })] })).toThrow('no course units')
    expect(parse({ data: [rawEvent({ ucs: ['invalid'] })] })).toThrow('malformed course unit')
    expect(parse({ data: [rawEvent({ ucs: [{}] })] })).toThrow('course unit without an id')
    expect(parse({ data: [rawEvent({ persons: 'bad' })] })).toThrow('no persons array')
    expect(parse({ data: [rawEvent({ persons: ['bad'] })] })).toThrow('invalid person entry')
    expect(parse({ data: [rawEvent({ persons: [{}] })] })).toThrow('invalid person entry')
    expect(parse({ data: [rawEvent({ rooms: 'bad' })] })).toThrow('no rooms array')
    expect(parse({ data: [rawEvent({ rooms: ['bad'] })] })).toThrow('invalid room entry')
    expect(parse({ data: [rawEvent({ rooms: [{}] })] })).toThrow('invalid room entry')
  })

  it('keeps valid empty persons and rooms arrays', () => {
    const schedule = parseCalendarOccurrenceSchedule({ data: [rawEvent({ persons: [], rooms: [] })] }, 584060)

    expect(schedule.lessons[0]!.professors).toEqual([])
    expect(schedule.lessons[0]!.location).toBeNull()
  })

  it('rejects an occurrence without a usable faculty before contacting Sigarra', async () => {
    const { stub, requests, logins } = createSigarraFetch({ data: [rawEvent()] })
    const source = createSigarraCalendarClassSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
    })

    await expectRejects(
      source.fetchSchedule({
        id: 584060,
        year: 2026,
        courseId: 339,
        semester: 1,
        faculty: null,
      }),
      'has no Sigarra faculty',
    )
    expect(requests).toEqual([])
    expect(logins()).toBe(0)
  })

  it('fetches the occurrence calendar with the faculty URL, periods and session cookie', async () => {
    const { stub, requests, logins } = createSigarraFetch({ data: [rawEvent()] })
    const source = createSigarraCalendarClassSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
    })

    const schedule = await source.fetchSchedule({
      id: 584060,
      year: 2026,
      courseId: 339,
      semester: 1,
      faculty: 'flup',
    })

    expect(schedule.lessons).toHaveLength(1)
    expect(logins()).toBe(1)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.cookie).toContain('SI_SECURITY=secret-1')
    expect(requests[0]!.url.pathname).toBe('/calendarios-api/api/v1/events/flup/uc/584060/')
    expect([...requests[0]!.url.searchParams.getAll('period')]).toEqual(['1', '2', '4', '5', '8'])
  })

  describe('regression #1078', () => {
    // https://github.com/NIAEFEUP/tts/issues/1078
    it('loads a FLUP occurrence from its faculty calendar instead of the FEUP-only source', async () => {
      const { stub, requests } = createSigarraFetch({ data: [rawEvent()] })
      const source = createSigarraCalendarClassSync({ username: 'u', password: 'p', fetch: stub })

      const schedule = await source.fetchSchedule({
        id: 584060,
        year: 2026,
        courseId: 339,
        semester: 1,
        faculty: 'flup',
      })

      expect(schedule.lessons.map((lesson) => lesson.classNames)).toEqual([['1ARQU01']])
      expect(requests[0]!.url.pathname).toBe('/calendarios-api/api/v1/events/flup/uc/584060/')
    })
  })

  it('surfaces a non-OK calendar response with its status', async () => {
    const { stub } = createSigarraFetch({}, 403)
    const source = createSigarraCalendarClassSync({ username: 'u', password: 'p', fetch: stub })

    await expectRejects(
      source.fetchSchedule({ id: 584060, year: 2026, courseId: 339, semester: 1, faculty: 'flup' }),
      'returned 403',
    )
  })

  it('surfaces an invalid JSON calendar response clearly', async () => {
    const stub = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
      if (url.pathname.endsWith('/vld_validacao.validacao')) {
        return new Response(null, { status: 200, headers: { 'Set-Cookie': 'SI_SECURITY=x; Path=/' } })
      }
      return new Response('Status: 404', { status: 200 })
    }) as typeof fetch
    const source = createSigarraCalendarClassSync({ username: 'u', password: 'p', fetch: stub })

    await expectRejects(
      source.fetchSchedule({ id: 584060, year: 2026, courseId: 339, semester: 1, faculty: 'flup' }),
      'returned invalid JSON',
    )
  })
})
