import { describe, expect, it } from 'bun:test'

import { professorChanges, slotChanged } from '@/infrastructure/database/repositories/catalog-class-diff'

const lesson = {
  id: 11318627,
  lessonType: 'PL',
  dayOfWeek: 5,
  startMinute: 840,
  durationMin: 180,
  location: 'B223',
  classNames: ['1MESW02'],
  professors: [],
}

describe('catalog class diff helpers', () => {
  it('leaves an identical slot untouched', () => {
    expect(slotChanged(lesson, lesson)).toBe(false)
  })

  it('detects every field the timetable renders', () => {
    expect(slotChanged({ ...lesson, lessonType: 'TP' }, lesson)).toBe(true)
    expect(slotChanged({ ...lesson, dayOfWeek: 4 }, lesson)).toBe(true)
    expect(slotChanged({ ...lesson, startMinute: 900 }, lesson)).toBe(true)
    expect(slotChanged({ ...lesson, durationMin: 120 }, lesson)).toBe(true)
    expect(slotChanged({ ...lesson, location: 'B117' }, lesson)).toBe(true)
  })

  it('fills a missing professor field without overwriting a known one', () => {
    expect(professorChanges({ acronym: 'JAMG', name: null }, { id: 1, acronym: 'OTHER', name: 'Name' })).toEqual({
      name: 'Name',
    })
    expect(professorChanges({ acronym: null, name: 'Name' }, { id: 1, acronym: 'JAMG', name: 'Other' })).toEqual({
      acronym: 'JAMG',
    })
  })

  it('does nothing when both professor fields are already known', () => {
    expect(professorChanges({ acronym: 'JAMG', name: 'Name' }, { id: 1, acronym: 'OTHER', name: 'Other' })).toBeNull()
  })
})
