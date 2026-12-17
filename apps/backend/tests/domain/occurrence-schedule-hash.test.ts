import { describe, expect, it } from 'bun:test'

import type { SyncedLesson } from '@/domain/ports/catalog-class-sync'
import { occurrenceScheduleHash } from '@/domain/services/occurrence-schedule-hash'

function lesson(overrides: Partial<SyncedLesson> = {}): SyncedLesson {
  return {
    id: 1001,
    lessonType: 'TP',
    dayOfWeek: 1,
    startMinute: 480,
    durationMin: 120,
    location: 'B101',
    classNames: ['L1_TP1'],
    professors: [{ id: 42, acronym: 'JDO', name: 'John Doe' }],
    ...overrides,
  }
}

describe('occurrenceScheduleHash', () => {
  it('returns a 64-char hex digest', () => {
    expect(occurrenceScheduleHash({ lessons: [lesson()] })).toMatch(/^[0-9a-f]{64}$/)
  })

  it('hashes an empty schedule deterministically', () => {
    const first = occurrenceScheduleHash({ lessons: [] })

    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(occurrenceScheduleHash({ lessons: [] })).toBe(first)
  })

  it('is independent of lesson order', () => {
    const first = lesson({ id: 1 })
    const second = lesson({ id: 2, dayOfWeek: 2, startMinute: 600 })

    expect(occurrenceScheduleHash({ lessons: [first, second] })).toBe(
      occurrenceScheduleHash({ lessons: [second, first] }),
    )
  })

  it('ignores lesson ids and professor names', () => {
    const base = occurrenceScheduleHash({ lessons: [lesson()] })
    const changed = occurrenceScheduleHash({
      lessons: [
        lesson({
          id: 9999,
          professors: [{ id: 42, acronym: 'JDO', name: 'Someone Else' }],
        }),
      ],
    })

    expect(changed).toBe(base)
  })

  it.each([
    ['lessonType', { lessonType: 'T' }],
    ['dayOfWeek', { dayOfWeek: 2 }],
    ['startMinute', { startMinute: 481 }],
    ['durationMin', { durationMin: 60 }],
    ['location', { location: 'B202' }],
    ['classNames', { classNames: ['L1_TP2'] }],
    ['professor id', { professors: [{ id: 43, acronym: 'JDO', name: 'John Doe' }] }],
    ['professor acronym', { professors: [{ id: 42, acronym: 'ABC', name: 'John Doe' }] }],
  ] satisfies [string, Partial<SyncedLesson>][])('changes when %s changes', (_field, overrides) => {
    expect(occurrenceScheduleHash({ lessons: [lesson(overrides)] })).not.toBe(
      occurrenceScheduleHash({ lessons: [lesson()] }),
    )
  })

  it('ignores duplicate class names and professor order', () => {
    const base = occurrenceScheduleHash({
      lessons: [
        lesson({
          classNames: ['L1_TP1', 'L1_TP2'],
          professors: [
            { id: 1, acronym: 'AAA', name: 'A' },
            { id: 2, acronym: 'BBB', name: 'B' },
          ],
        }),
      ],
    })

    expect(
      occurrenceScheduleHash({
        lessons: [
          lesson({
            classNames: ['L1_TP2', 'L1_TP1', 'L1_TP1'],
            professors: [
              { id: 2, acronym: 'BBB', name: 'B' },
              { id: 1, acronym: 'AAA', name: 'A' },
            ],
          }),
        ],
      }),
    ).toBe(base)
  })
})
