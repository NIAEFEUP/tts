import { describe, expect, it } from 'bun:test'

import {
  createSigarraScheduleSync,
  parseWeeklySchedule,
  scheduleSemester,
  semesterWeeks,
} from '@/infrastructure/external/sigarra-schedule-sync'

import { expectRejects } from '../support/promise-assertions'

const date = (value: string) => new Date(`${value}T00:00:00Z`)

/**
 * A `fetch` stub for the two endpoints the adapter touches: the service-account
 * login and the weekly student schedule. `schedule(week)` is called once per
 * schedule request, with the week index starting at 0.
 */
function createSigarraFetch({
  schedule,
  firstRequestStatus,
}: {
  schedule: (week: number) => unknown
  firstRequestStatus?: number
}) {
  const requests: Array<{ url: URL; cookie: string | null }> = []
  let logins = 0
  let scheduleRequests = 0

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

    scheduleRequests++
    requests.push({ url, cookie: headers.get('cookie') })

    if (firstRequestStatus && scheduleRequests === 1) return new Response(null, { status: firstRequestStatus })

    return Response.json(schedule(scheduleRequests - 1))
  }) as typeof fetch

  return { stub, requests, logins: () => logins }
}

describe('sigarra schedule sync', () => {
  it('maps the stored active term to its calendar bounds', () => {
    expect(scheduleSemester({ year: 2025, semester: 1 })).toEqual({
      academicYear: 2025,
      semester: 1,
      firstDay: date('2025-09-01'),
      lastDay: date('2026-01-31'),
    })
    expect(scheduleSemester({ year: 2025, semester: 2 })).toEqual({
      academicYear: 2025,
      semester: 2,
      firstDay: date('2026-02-01'),
      lastDay: date('2026-07-31'),
    })
  })

  it('walks one start date per week of the semester', () => {
    const weeks = semesterWeeks({ year: 2025, semester: 2 })

    expect(weeks[0]).toEqual(date('2026-02-01'))
    expect(weeks.at(-1)).toEqual(date('2026-07-26'))
    expect(weeks).toHaveLength(26)
    expect(weeks[1]!.getTime() - weeks[0]!.getTime()).toBe(7 * 24 * 60 * 60 * 1000)
  })

  it('rejects a weekly body without a horario array', () => {
    expect(() => parseWeeklySchedule({})).toThrow('horario')
    expect(() => parseWeeklySchedule({ horario: null })).toThrow('horario')
    expect(() => parseWeeklySchedule(null)).toThrow('horario')
  })

  it('accepts an empty horario array as a week with no classes', () => {
    expect(parseWeeklySchedule({ horario: [] })).toEqual([])
  })

  it('walks every week, dedupes classes, and keeps only TP/PL', async () => {
    const { stub, requests, logins } = createSigarraFetch({
      schedule: (week) =>
        week === 0
          ? {
              horario: [
                { ocorrencia_id: 111, turma_sigla: '1LEIC01', tipo: 'TP' },
                { ocorrencia_id: 111, turma_sigla: '1LEIC01', tipo: 'PL' },
                { ocorrencia_id: 999, turma_sigla: 'T1', tipo: 'T' },
                { ocorrencia_id: 999, turma_sigla: 'O1', tipo: 'O' },
                { ocorrencia_id: 222, turma_sigla: '1LEIC02', tipo: 'PL' },
                { ocorrencia_id: 333, turma_sigla: '1LEIC01+1LEIC02', tipo: 'TP' },
              ],
            }
          : { horario: [] },
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    const result = await sync.fetchEnrollments('up202012345')

    expect(result).toEqual([
      { occurrenceId: 111, occurrenceYear: 2025, className: '1LEIC01' },
      { occurrenceId: 222, occurrenceYear: 2025, className: '1LEIC02' },
      { occurrenceId: 333, occurrenceYear: 2025, className: '1LEIC01' },
    ])
    expect(requests).toHaveLength(26)
    expect(logins()).toBe(1)
    expect(requests[0]!.url.searchParams.get('pv_codigo')).toBe('202012345')
    expect(requests[0]!.url.searchParams.get('pv_semana_ini')).toBe('20260201')
    expect(requests[0]!.url.searchParams.get('pv_semana_fim')).toBe('20260207')
    expect(requests.every((request) => request.cookie === 'SI_SECURITY=secret-1')).toBe(true)
  })

  it('bounds the weekly requests in flight', async () => {
    const WEEK_MS = 7 * 24 * 60 * 60 * 1000
    const SEMESTER_START = Date.UTC(2026, 1, 1) // 2026-02-01, the first semester week
    let inFlight = 0
    let maxInFlight = 0
    let logins = 0
    let scheduleRequests = 0

    const stub = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)

      if (url.pathname.endsWith('/vld_validacao.validacao')) {
        logins++
        return new Response(null, {
          status: 200,
          headers: { 'Set-Cookie': `SI_SECURITY=secret-${logins}; Path=/` },
        })
      }

      scheduleRequests++
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 10))
      inFlight--

      const raw = url.searchParams.get('pv_semana_ini')!
      const weekStart = Date.UTC(Number(raw.slice(0, 4)), Number(raw.slice(4, 6)) - 1, Number(raw.slice(6, 8)))
      const week = Math.round((weekStart - SEMESTER_START) / WEEK_MS)

      return Response.json({
        horario: [{ ocorrencia_id: 1000 + week, turma_sigla: `1LEIC${week}`, tipo: 'TP' }],
      })
    }) as typeof fetch

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    const result = await sync.fetchEnrollments('202012345')

    expect(logins).toBe(1)
    expect(scheduleRequests).toBe(26)
    expect(result).toHaveLength(26)
    expect(result.map((enrollment) => enrollment.occurrenceId).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 26 }, (_, week) => 1000 + week),
    )
    expect(maxInFlight).toBeGreaterThan(1)
    expect(maxInFlight).toBeLessThanOrEqual(4)
  })

  it('falls back to one worker when concurrency is not finite', async () => {
    const { stub, requests } = createSigarraFetch({ schedule: () => ({ horario: [] }) })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: Number.NaN,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    expect(await sync.fetchEnrollments('202012345')).toEqual([])
    expect(requests).toHaveLength(26)
  })

  it('shares one re-login when concurrent weeks expire at once', async () => {
    let logins = 0
    let firstAttempts = 0
    let releaseFirstAttempts: () => void = () => {}
    const allFirstAttempts = new Promise<void>((resolve) => {
      releaseFirstAttempts = resolve
    })
    const requests: Array<{ cookie: string | null }> = []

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

      requests.push({ cookie })
      if (cookie === 'SI_SECURITY=secret-1') {
        firstAttempts++
        if (firstAttempts === 4) releaseFirstAttempts()
        await allFirstAttempts
        return new Response(null, { status: 403 })
      }

      return Response.json({ horario: [] })
    }) as typeof fetch

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 4,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    expect(await sync.fetchEnrollments('202012345')).toEqual([])
    expect(logins).toBe(2)
    expect(requests.filter((request) => request.cookie === 'SI_SECURITY=secret-1')).toHaveLength(4)
    expect(requests.filter((request) => request.cookie === 'SI_SECURITY=secret-2')).toHaveLength(26)
    expect(requests).toHaveLength(30)
  })

  it('waits for in-flight requests before rejecting', async () => {
    const WEEK_MS = 7 * 24 * 60 * 60 * 1000
    const SEMESTER_START = Date.UTC(2026, 1, 1)
    let slowRequestSettled = false

    const stub = (async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)

      if (url.pathname.endsWith('/vld_validacao.validacao')) {
        return new Response(null, { status: 200, headers: { 'Set-Cookie': 'SI_SECURITY=secret; Path=/' } })
      }

      const raw = url.searchParams.get('pv_semana_ini')!
      const weekStart = Date.UTC(Number(raw.slice(0, 4)), Number(raw.slice(4, 6)) - 1, Number(raw.slice(6, 8)))
      const week = Math.round((weekStart - SEMESTER_START) / WEEK_MS)

      if (week === 0) return new Response(null, { status: 500 })

      await new Promise((resolve) => setTimeout(resolve, 20))
      slowRequestSettled = true
      return Response.json({ horario: [] })
    }) as typeof fetch

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 2,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'Sigarra schedule returned 500')
    expect(slowRequestSettled).toBe(true)
  })

  it('signs in again once when the service-account session expires', async () => {
    const { stub, requests, logins } = createSigarraFetch({
      schedule: () => ({ horario: [] }),
      firstRequestStatus: 403,
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    expect(await sync.fetchEnrollments('202012345')).toEqual([])
    expect(logins()).toBe(2)
    // One rejected request, its retry, then the remaining 25 weeks.
    expect(requests).toHaveLength(27)
    expect(requests[0]!.cookie).toBe('SI_SECURITY=secret-1')
    expect(requests[1]!.cookie).toBe('SI_SECURITY=secret-2')
  })

  it('fails instead of turning a missing horario into an empty schedule', async () => {
    const { stub } = createSigarraFetch({ schedule: () => ({}) })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'horario')
  })

  it('fails instead of dropping a tracked assignment without a class name', async () => {
    const { stub, requests } = createSigarraFetch({
      schedule: () => ({ horario: [{ ocorrencia_id: 111, turma_sigla: '', tipo: 'TP' }] }),
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'TP assignment')
    // One week is enough: the first unusable assignment fails the refresh.
    expect(requests).toHaveLength(1)
  })

  it('fails instead of dropping a tracked assignment with a non-numeric occurrence id', async () => {
    const { stub } = createSigarraFetch({
      schedule: () => ({ horario: [{ ocorrencia_id: 'not-a-number', turma_sigla: '1LEIC01', tipo: 'PL' }] }),
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'PL assignment')
  })

  it('fails instead of coercing a null occurrence id to zero', async () => {
    const { stub } = createSigarraFetch({
      schedule: () => ({ horario: [{ ocorrencia_id: null, turma_sigla: '1LEIC01', tipo: 'TP' }] }),
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'TP assignment')
  })

  it('fails when an item has no lesson type', async () => {
    const { stub } = createSigarraFetch({
      schedule: () => ({ horario: [{ ocorrencia_id: 111, turma_sigla: '1LEIC01' }] }),
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'lesson type')
  })

  it('fails when the lesson type is blank', async () => {
    const { stub } = createSigarraFetch({
      schedule: () => ({ horario: [{ ocorrencia_id: 111, turma_sigla: '1LEIC01', tipo: '   ' }] }),
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'lesson type')
  })

  it('fails before any request when the service account is not configured', async () => {
    const { stub, requests } = createSigarraFetch({ schedule: () => ({ horario: [] }) })

    const sync = createSigarraScheduleSync({
      username: '',
      password: '',
      fetch: stub,
      concurrency: 1,
      source: 'weekly',
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'not configured')
    expect(requests).toHaveLength(0)
  })
})

const CALENDAR_EVENTS_URL =
  'https://sigarra.up.pt/calendarios-api/api/v1/events/feup/student/202207150/?academic_year=2026' +
  '&pv_turma_ocorr=FEUP_587179_216294&period=1'

const CALENDAR_EVENTS = {
  data: [
    {
      start: '2026-09-18T11:00:00',
      typology: { acronym: 'TP' },
      ucs: [{ sigarra_id: 587179 }],
      classes: [{ sigarra_id: 216294, acronym: '1MESW02' }],
    },
  ],
}

/**
 * A `fetch` stub for the three endpoints the calendar adapter touches: the
 * service-account login, the student schedule page and the events URL. The
 * weekly endpoint stays available so the fallback can be asserted separately.
 */
function createSigarraCalendarFetch({
  page = `<div data-evt-source-url="${CALENDAR_EVENTS_URL}"></div>`,
  events = CALENDAR_EVENTS,
  pageStatus = 200,
  eventsStatus = 200,
  schedule = () => ({ horario: [] }),
}: {
  page?: string
  events?: unknown
  pageStatus?: number
  eventsStatus?: number
  schedule?: (week: number) => unknown
} = {}) {
  const pageRequests: URL[] = []
  const eventRequests: URL[] = []
  const weeklyRequests: URL[] = []
  let logins = 0

  const stub = (async (input: RequestInfo | URL) => {
    const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)

    if (url.pathname.endsWith('/vld_validacao.validacao')) {
      logins++
      return new Response(null, {
        status: 200,
        headers: { 'Set-Cookie': `SI_SECURITY=secret-${logins}; Path=/` },
      })
    }

    if (url.pathname.endsWith('/hor_geral.estudantes_view')) {
      pageRequests.push(url)
      if (pageStatus !== 200) return new Response(null, { status: pageStatus })
      return new Response(page, { headers: { 'Content-Type': 'text/html' } })
    }

    if (url.pathname.startsWith('/calendarios-api/')) {
      eventRequests.push(url)
      if (eventsStatus !== 200) return new Response(null, { status: eventsStatus })
      return Response.json(events)
    }

    weeklyRequests.push(url)
    return Response.json(schedule(weeklyRequests.length - 1))
  }) as typeof fetch

  return { stub, pageRequests, eventRequests, weeklyRequests, logins: () => logins }
}

describe('sigarra calendar schedule sync', () => {
  it('reads the whole semester from the calendar and skips the weekly walk', async () => {
    const { stub, pageRequests, eventRequests, weeklyRequests, logins } = createSigarraCalendarFetch()

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      activeTerm: () => ({ year: 2026, semester: 1 }),
    })

    expect(await sync.fetchEnrollments('up202207150')).toEqual([
      { occurrenceId: 587179, occurrenceYear: 2026, className: '1MESW02' },
    ])
    expect(logins()).toBe(1)
    expect(pageRequests).toHaveLength(1)
    expect(pageRequests[0]!.searchParams.get('pv_num_unico')).toBe('202207150')
    expect(pageRequests[0]!.searchParams.get('pv_ano_lectivo')).toBe('2026')
    expect(pageRequests[0]!.searchParams.get('pv_periodos')).toBe('1')
    expect(eventRequests).toHaveLength(1)
    expect(eventRequests[0]!.searchParams.getAll('pv_turma_ocorr')).toEqual(['FEUP_587179_216294'])
    expect(weeklyRequests).toHaveLength(0)
  })

  it('records the academic year of the semester in session', async () => {
    const { stub, pageRequests } = createSigarraCalendarFetch({
      page: '<html></html>',
      schedule: () => ({ horario: [{ ocorrencia_id: 111, turma_sigla: '1LEIC01', tipo: 'TP' }] }),
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      activeTerm: () => ({ year: 2025, semester: 2 }),
    })

    expect(await sync.fetchEnrollments('202012345')).toEqual([
      { occurrenceId: 111, occurrenceYear: 2025, className: '1LEIC01' },
    ])
    expect(pageRequests[0]!.searchParams.get('pv_ano_lectivo')).toBe('2025')
    expect(pageRequests[0]!.searchParams.get('pv_periodos')).toBe('2')
  })

  it('falls back to the weekly walk when the page has no calendar source URL', async () => {
    const { stub, pageRequests, eventRequests, weeklyRequests } = createSigarraCalendarFetch({
      page: '<html><body>no calendar here</body></html>',
      schedule: () => ({ horario: [{ ocorrencia_id: 111, turma_sigla: '1LEIC01', tipo: 'TP' }] }),
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      activeTerm: () => ({ year: 2026, semester: 1 }),
    })

    expect(await sync.fetchEnrollments('202012345')).toEqual([
      { occurrenceId: 111, occurrenceYear: 2026, className: '1LEIC01' },
    ])
    expect(pageRequests).toHaveLength(1)
    expect(eventRequests).toHaveLength(0)
    expect(weeklyRequests).toHaveLength(22)
  })

  it('falls back to the weekly walk when the events request fails', async () => {
    const { stub, eventRequests, weeklyRequests } = createSigarraCalendarFetch({
      eventsStatus: 500,
      schedule: () => ({ horario: [] }),
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      concurrency: 1,
      activeTerm: () => ({ year: 2026, semester: 1 }),
    })

    expect(await sync.fetchEnrollments('202012345')).toEqual([])
    expect(eventRequests).toHaveLength(1)
    expect(weeklyRequests).toHaveLength(22)
  })

  it('does not fall back when the source is pinned to the calendar', async () => {
    const { stub, weeklyRequests } = createSigarraCalendarFetch({
      page: '<html><body>no calendar here</body></html>',
    })

    const sync = createSigarraScheduleSync({
      username: 'up202000001',
      password: 'secret',
      fetch: stub,
      source: 'calendar',
      activeTerm: () => ({ year: 2026, semester: 1 }),
    })

    await expectRejects(sync.fetchEnrollments('202012345'), 'calendar source URL')
    expect(weeklyRequests).toHaveLength(0)
  })
})
