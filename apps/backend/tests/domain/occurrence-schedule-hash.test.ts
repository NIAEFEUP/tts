import { describe, expect, it } from 'bun:test'

import type { OccurrenceSchedule, SyncedLesson } from '@/domain/ports/catalog-class-sync'
import { occurrenceScheduleHash } from '@/domain/services/occurrence-schedule-hash'

const lesson = (overrides: Partial<SyncedLesson> = {}): SyncedLesson => ({
  id: 1,
  lessonType: 'TP',
  dayOfWeek: 1,
  startMinute: 480,
  durationMin: 120,
  location: 'B101',
  classNames: ['1LEIC01'],
  professors: [{ id: 10, acronym: 'ABC', name: 'Ana Example' }],
  ...overrides,
})

const schedule = (...lessons: SyncedLesson[]): OccurrenceSchedule => ({ lessons })

describe('occurrence schedule hash', () => {
  it('is deterministic for the same lessons in a different order', () => {
    const first = lesson({ id: 1, dayOfWeek: 1, startMinute: 480 })
    const second = lesson({ id: 2, dayOfWeek: 2, startMinute: 600 })

    expect(occurrenceScheduleHash(schedule(first, second))).toBe(occurrenceScheduleHash(schedule(second, first)))
  })

  it('ignores Sigarra aula ids and professor display names', () => {
    const original = schedule(lesson())
    const recreated = schedule(lesson({ id: 999, professors: [{ id: 10, acronym: 'ABC', name: 'Ana Renamed' }] }))

    expect(occurrenceScheduleHash(recreated)).toBe(occurrenceScheduleHash(original))
  })

  it('changes when a slot field changes', () => {
    const original = occurrenceScheduleHash(schedule(lesson()))

    for (const changed of [
      lesson({ dayOfWeek: 2 }),
      lesson({ startMinute: 510 }),
      lesson({ durationMin: 90 }),
      lesson({ location: 'B202' }),
      lesson({ lessonType: 'PL' }),
    ]) {
      expect(occurrenceScheduleHash(schedule(changed))).not.toBe(original)
    }
  })

  it('changes when the class set or a professor changes', () => {
    const original = occurrenceScheduleHash(schedule(lesson()))

    expect(occurrenceScheduleHash(schedule(lesson({ classNames: ['1LEIC02'] })))).not.toBe(original)
    expect(occurrenceScheduleHash(schedule(lesson({ classNames: ['1LEIC01', '1LEIC02'] })))).not.toBe(original)
    expect(
      occurrenceScheduleHash(schedule(lesson({ professors: [{ id: 11, acronym: 'XYZ', name: 'Ana Example' }] }))),
    ).not.toBe(original)
    expect(
      occurrenceScheduleHash(schedule(lesson({ professors: [{ id: 10, acronym: 'ZZZ', name: 'Ana Example' }] }))),
    ).not.toBe(original)
  })

  it('ignores duplicate class names and professor order', () => {
    const original = occurrenceScheduleHash(
      schedule(
        lesson({
          classNames: ['1LEIC01', '1LEIC02'],
          professors: [
            { id: 10, acronym: 'ABC', name: 'Ana Example' },
            { id: 11, acronym: 'XYZ', name: 'Bruno Example' },
          ],
        }),
      ),
    )

    const reordered = occurrenceScheduleHash(
      schedule(
        lesson({
          classNames: ['1LEIC02', '1LEIC01', '1LEIC01'],
          professors: [
            { id: 11, acronym: 'XYZ', name: 'Bruno Example' },
            { id: 10, acronym: 'ABC', name: 'Ana Example' },
          ],
        }),
      ),
    )

    expect(reordered).toBe(original)
  })

  it('returns a 64-character hex digest and hashes an empty schedule', () => {
    expect(occurrenceScheduleHash(schedule(lesson()))).toMatch(/^[0-9a-f]{64}$/)
    expect(occurrenceScheduleHash(schedule())).toMatch(/^[0-9a-f]{64}$/)
    expect(occurrenceScheduleHash(schedule())).not.toBe(occurrenceScheduleHash(schedule(lesson())))
  })
})
