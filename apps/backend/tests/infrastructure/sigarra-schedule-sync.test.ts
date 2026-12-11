import { describe, expect, it } from 'bun:test'

import {
  createSigarraScheduleSync,
  parseWeeklySchedule,
  semesterFor,
  semesterWeeks,
} from '@/infrastructure/external/sigarra-schedule-sync'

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
  it('selects the semester in session, including the September and February transitions', () => {
    expect(semesterFor(date('2025-09-01'))).toEqual({
      academicYear: 2025,
      firstDay: date('2025-09-01'),
      lastDay: date('2026-01-31'),
    })
    expect(semesterFor(date('2026-01-31'))).toEqual({
      academicYear: 2025,
      firstDay: date('2025-09-01'),
      lastDay: date('2026-01-31'),
    })
    expect(semesterFor(date('2026-02-01'))).toEqual({
      academicYear: 2025,
      firstDay: date('2026-02-01'),
      lastDay: date('2026-07-31'),
    })
    expect(semesterFor(date('2026-08-15'))).toEqual({
      academicYear: 2025,
      firstDay: date('2026-02-01'),
      lastDay: date('2026-07-31'),
    })
  })

  it('walks one start date per week of the semester', () => {
    const weeks = semesterWeeks(semesterFor(date('2026-03-01')))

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
      now: () => date('2026-03-01'),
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
      now: () => date('2026-03-01'),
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).resolves.toEqual([])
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).resolves.toEqual([])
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).rejects.toThrow('Sigarra schedule returned 500')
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).resolves.toEqual([])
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).rejects.toThrow('horario')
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).rejects.toThrow('TP assignment')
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).rejects.toThrow('PL assignment')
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).rejects.toThrow('lesson type')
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
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).rejects.toThrow('lesson type')
  })

  it('fails before any request when the service account is not configured', async () => {
    const { stub, requests } = createSigarraFetch({ schedule: () => ({ horario: [] }) })

    const sync = createSigarraScheduleSync({
      username: '',
      password: '',
      fetch: stub,
      concurrency: 1,
      now: () => date('2026-03-01'),
    })

    await expect(sync.fetchEnrollments('202012345')).rejects.toThrow('not configured')
    expect(requests).toHaveLength(0)
  })
})
