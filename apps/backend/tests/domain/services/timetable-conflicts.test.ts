import { describe, expect, it } from 'bun:test'

import { findTimetableConflicts } from '@/domain/services/timetable-conflicts'
import type { ConflictSlot, HeldLessonOrigin } from '@/domain/services/timetable-conflicts'

const OCCURRENCE_ID = 587177
const OCCURRENCE_YEAR = 2025

function slot(overrides: Partial<ConflictSlot> = {}): ConflictSlot {
  return { id: 1, lessonType: 'TP', dayOfWeek: 2, startMinute: 540, durationMin: 120, ...overrides }
}

function held(origin: Partial<HeldLessonOrigin> = {}, overrides: Partial<ConflictSlot> = {}) {
  return {
    ...slot(overrides),
    occurrenceId: 586990,
    occurrenceYear: OCCURRENCE_YEAR,
    classId: 610,
    className: '2MIEIC03',
    ...origin,
  }
}

function conflicts(input: {
  taken?: ConflictSlot[]
  held?: ReturnType<typeof held>[]
  occurrenceId?: number
  occurrenceYear?: number
}) {
  return findTimetableConflicts({
    userId: 'up202000001',
    occurrenceId: input.occurrenceId ?? OCCURRENCE_ID,
    occurrenceYear: input.occurrenceYear ?? OCCURRENCE_YEAR,
    taken: input.taken ?? [],
    held: input.held ?? [],
  })
}

describe('timetable conflicts', () => {
  it('reports a lesson clashing with another course unit on the same day', () => {
    const taken = slot({ id: 901, startMinute: 570, durationMin: 90 })
    const other = held({}, { id: 902, startMinute: 630, durationMin: 120 })

    expect(conflicts({ taken: [taken], held: [other] })).toEqual([{ userId: 'up202000001', taken, held: other }])
  })

  it('ignores lessons on different days', () => {
    expect(
      conflicts({ taken: [slot({ dayOfWeek: 2 })], held: [held({}, { dayOfWeek: 3, startMinute: 540 })] }),
    ).toEqual([])
  })

  it('ignores lessons that only touch, since the intervals must overlap', () => {
    // 09:00–10:30 against 10:30–12:00.
    expect(
      conflicts({
        taken: [slot({ startMinute: 540, durationMin: 90 })],
        held: [held({}, { startMinute: 630, durationMin: 90 })],
      }),
    ).toEqual([])
  })

  it('reports a lesson that starts before the held one and runs into it', () => {
    expect(
      conflicts({
        taken: [slot({ startMinute: 540, durationMin: 120 })],
        held: [held({}, { startMinute: 600, durationMin: 60 })],
      }),
    ).toHaveLength(1)
  })

  it('skips pairs from the move’s own occurrence, where the shared lecture lives', () => {
    expect(
      conflicts({
        taken: [slot({ id: 901 })],
        held: [held({ occurrenceId: OCCURRENCE_ID, occurrenceYear: OCCURRENCE_YEAR, classId: 501 })],
      }),
    ).toEqual([])
  })

  it('still compares a different course unit that happens to reuse the occurrence id in another year', () => {
    expect(
      conflicts({
        taken: [slot()],
        held: [held({ occurrenceId: OCCURRENCE_ID, occurrenceYear: OCCURRENCE_YEAR - 1 })],
      }),
    ).toHaveLength(1)
  })

  it('reports lectures and optional lessons too, leaving severity to the caller', () => {
    expect(
      conflicts({
        taken: [slot({ lessonType: 'T' })],
        held: [held({}, { lessonType: 'O' })],
      }),
    ).toHaveLength(1)
  })

  it('reports one conflict per clashing held lesson', () => {
    const result = conflicts({
      taken: [slot({ id: 901 })],
      held: [held({ classId: 610 }, { id: 902 }), held({ classId: 620 }, { id: 903 })],
    })

    expect(result.map((conflict) => conflict.held.classId)).toEqual([610, 620])
    expect(result.every((conflict) => conflict.userId === 'up202000001')).toBe(true)
  })

  it('returns nothing when the move brings no lessons', () => {
    expect(conflicts({ taken: [], held: [held()] })).toEqual([])
  })
})
