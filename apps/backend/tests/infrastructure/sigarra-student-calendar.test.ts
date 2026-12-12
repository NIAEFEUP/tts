import { describe, expect, it } from 'bun:test'

import {
  parseStudentCalendar,
  parseStudentCalendarPage,
  toScheduleEnrollments,
} from '@/infrastructure/external/sigarra-student-calendar'

const date = (value: string) => new Date(`${value}T00:00:00Z`)

const STUDENT = '202207150'

const EVENTS_URL =
  `https://sigarra.up.pt/calendarios-api/api/v1/events/feup/student/${STUDENT}/?academic_year=2026` +
  '&pv_turma_ocorr=FEUP_587179_216294' +
  '&pv_turma_ocorr=FEUP_587177_216294' +
  '&pv_turma_ocorr=FEUP_587180_216294' +
  '&pv_turma_ocorr=FEUP_587184_216295' +
  '&pv_turma_ocorr=FEUP_587178_216293' +
  '&pv_turma_ocorr=FEUP_587185_216296' +
  '&period=1&period=2'

const pageWith = (url: string) => `<div id="cal-shadow-container" data-evt-source-url="${url}"></div>`

const event = ({
  start = '2026-09-18T11:00:00',
  lessonType = 'TP',
  occurrenceId,
  classes,
}: {
  start?: string
  lessonType?: string
  occurrenceId: number
  classes: Array<readonly [number, string]>
}) => ({
  start,
  typology: { acronym: lessonType },
  ucs: [{ sigarra_id: occurrenceId }],
  classes: classes.map(([id, acronym]) => ({ sigarra_id: id, acronym })),
})

describe('sigarra student calendar', () => {
  it('extracts the events URL and the class allow-list from the schedule page', () => {
    const source = parseStudentCalendarPage(pageWith(EVENTS_URL))

    expect(source).not.toBeNull()
    expect(source!.url.pathname).toBe(`/calendarios-api/api/v1/events/feup/student/${STUDENT}/`)
    expect([...source!.allowedClasses].sort()).toEqual([
      '587177:216294',
      '587178:216293',
      '587179:216294',
      '587180:216294',
      '587184:216295',
      '587185:216296',
    ])
  })

  it('decodes an HTML-escaped attribute', () => {
    const source = parseStudentCalendarPage(pageWith(EVENTS_URL.replaceAll('&', '&amp;')))

    expect(source).not.toBeNull()
    expect(source!.url.searchParams.getAll('pv_turma_ocorr')).toHaveLength(6)
  })

  it('returns null instead of following a foreign or malformed source URL', () => {
    expect(parseStudentCalendarPage('<div>no calendar here</div>')).toBeNull()
    expect(parseStudentCalendarPage(pageWith('not a url'))).toBeNull()
    expect(parseStudentCalendarPage(pageWith('https://example.com/events/feup/student/202207150/'))).toBeNull()
    expect(
      parseStudentCalendarPage(pageWith('https://sigarra.up.pt/calendarios-api/api/v1/events/feup/student/202207150/')),
    ).toBeNull()
  })

  it('rejects a payload without a data array', () => {
    expect(() => parseStudentCalendar({})).toThrow('data array')
    expect(() => parseStudentCalendar({ data: null })).toThrow('data array')
    expect(() => parseStudentCalendar(null)).toThrow('data array')
  })

  it('accepts an empty data array as a semester with no events', () => {
    expect(parseStudentCalendar({ data: [] })).toEqual([])
  })

  it('keeps TP/PL and ignores untracked lesson types before validating their classes', () => {
    const events = parseStudentCalendar({
      data: [
        event({ occurrenceId: 111, classes: [[1, '1LEIC01']] }),
        event({ lessonType: 'T', occurrenceId: 999, classes: [] }),
        event({ lessonType: 'O', occurrenceId: 999, classes: [] }),
      ],
    })

    expect(events).toEqual([
      {
        start: '2026-09-18T11:00:00',
        lessonType: 'TP',
        ucs: [{ id: 111 }],
        classes: [{ id: 1, acronym: '1LEIC01' }],
      },
    ])
  })

  it('fails instead of dropping a tracked event without a usable shape', () => {
    expect(() =>
      parseStudentCalendar({ data: [{ ...event({ occurrenceId: 111, classes: [[1, '1LEIC01']] }), typology: {} }] }),
    ).toThrow('lesson type')
    expect(() =>
      parseStudentCalendar({ data: [{ ...event({ occurrenceId: 111, classes: [[1, '1LEIC01']] }), start: '' }] }),
    ).toThrow('start date')
    expect(() => parseStudentCalendar({ data: [{ ...event({ occurrenceId: 111, classes: [] }) }] })).toThrow(
      'no classes',
    )
    expect(() => parseStudentCalendar({ data: [{ ...event({ occurrenceId: 111, classes: [[1, '']] }) }] })).toThrow(
      'id or acronym',
    )
    expect(() =>
      parseStudentCalendar({ data: [{ ...event({ occurrenceId: 111, classes: [[1, '1LEIC01']] }), ucs: [] }] }),
    ).toThrow('course units')
  })

  it('reproduces the weekly walk assignments, including composed and cross-expanded classes', () => {
    const source = parseStudentCalendarPage(pageWith(EVENTS_URL))!
    const events = parseStudentCalendar({
      data: [
        // ER: the student is in 1MESW02 only.
        event({ occurrenceId: 587179, classes: [[216294, '1MESW02']] }),
        // LES: a composed PL lesson plus a specific one.
        event({
          occurrenceId: 587177,
          classes: [
            [216293, '1MESW01'],
            [216294, '1MESW02'],
          ],
        }),
        event({ occurrenceId: 587177, classes: [[216294, '1MESW02']] }),
        // TS: a composed TP lesson plus a specific one.
        event({
          occurrenceId: 587180,
          classes: [
            [216293, '1MESW01'],
            [216294, '1MESW02'],
          ],
        }),
        event({ occurrenceId: 587180, classes: [[216294, '1MESW02']] }),
        // IPC: the calendar cross-expands a class requested for another UC.
        event({
          occurrenceId: 587178,
          classes: [
            [216293, '1MESW01'],
            [216294, '1MESW02'],
            [216295, '2MESW01'],
          ],
        }),
        // A pair the student is not enrolled in is ignored.
        event({ occurrenceId: 587178, classes: [[216299, '9MESW01']] }),
        // GP: a regular class.
        event({ occurrenceId: 587184, classes: [[216295, '2MESW01']] }),
        // Theoretical lessons are not tracked.
        event({ lessonType: 'T', occurrenceId: 587179, classes: [[216293, '1MESW01']] }),
        // The second semester belongs to the next sync, not this one.
        event({ start: '2027-02-10T11:00:00', occurrenceId: 587185, classes: [[216296, '1MESW03']] }),
      ],
    })

    const enrollments = toScheduleEnrollments(events, {
      academicYear: 2026,
      firstDay: date('2026-09-01'),
      lastDay: date('2027-01-31'),
      allowedClasses: source.allowedClasses,
    })

    expect(
      enrollments
        .map(({ occurrenceId, occurrenceYear, className }) => `${occurrenceId}:${className}:${occurrenceYear}`)
        .sort(),
    ).toEqual([
      '587177:1MESW01:2026',
      '587177:1MESW02:2026',
      '587178:1MESW01:2026',
      '587179:1MESW02:2026',
      '587180:1MESW01:2026',
      '587180:1MESW02:2026',
      '587184:2MESW01:2026',
    ])
  })

  it('includes the last day covered by the weekly walk', () => {
    const source = parseStudentCalendarPage(
      pageWith(
        'https://sigarra.up.pt/calendarios-api/api/v1/events/feup/student/202207150/?academic_year=2026' +
          '&pv_turma_ocorr=FEUP_587186_216297&pv_turma_ocorr=FEUP_587187_216298&period=1',
      ),
    )!
    const events = parseStudentCalendar({
      data: [
        event({ start: '2027-02-01T11:00:00', occurrenceId: 587186, classes: [[216297, '1MESW04']] }),
        event({ start: '2027-02-02T11:00:00', occurrenceId: 587187, classes: [[216298, '1MESW05']] }),
      ],
    })

    expect(
      toScheduleEnrollments(events, {
        academicYear: 2026,
        firstDay: date('2026-09-01'),
        lastDay: date('2027-01-31'),
        allowedClasses: source.allowedClasses,
      }),
    ).toEqual([{ occurrenceId: 587186, occurrenceYear: 2026, className: '1MESW04' }])
  })

  it('dedupes repeated lessons', () => {
    const source = parseStudentCalendarPage(pageWith(EVENTS_URL))!
    const classes = [[216294, '1MESW02']] as const
    const events = parseStudentCalendar({
      data: [
        event({ occurrenceId: 587179, classes: [...classes] }),
        event({ start: '2026-09-25T11:00:00', occurrenceId: 587179, classes: [...classes] }),
      ],
    })

    expect(
      toScheduleEnrollments(events, {
        academicYear: 2026,
        firstDay: date('2026-09-01'),
        lastDay: date('2027-01-31'),
        allowedClasses: source.allowedClasses,
      }),
    ).toEqual([{ occurrenceId: 587179, occurrenceYear: 2026, className: '1MESW02' }])
  })
})
