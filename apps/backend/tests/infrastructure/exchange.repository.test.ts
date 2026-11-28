import { describe, expect, it } from 'bun:test'

import { selectExcludedFromClassIds } from '@/infrastructure/database/repositories/prisma-exchange.repository'

// BD is taught in two courses (two units share the acronym) and in two years.
const courseUnits = [
  { id: 42, acronym: 'BD' },
  { id: 44, acronym: 'BD' },
  { id: 43, acronym: 'COMP' },
]
const occurrences = [
  { id: 587177, year: 2025, courseUnitId: 42 },
  { id: 587177, year: 2024, courseUnitId: 42 },
  { id: 587178, year: 2025, courseUnitId: 44 },
  { id: 587179, year: 2025, courseUnitId: 43 },
]
const classes = [
  { id: 1, name: '1LEIC01', occurrenceId: 587177, occurrenceYear: 2025 },
  { id: 2, name: '1LEIC02', occurrenceId: 587177, occurrenceYear: 2025 },
  { id: 3, name: '1LEIC02', occurrenceId: 587177, occurrenceYear: 2024 },
  { id: 4, name: '1MIEIC01', occurrenceId: 587178, occurrenceYear: 2025 },
  { id: 5, name: '1LEIC01', occurrenceId: 587179, occurrenceYear: 2025 },
]

describe('selectExcludedFromClassIds', () => {
  it('excludes every class of a filtered acronym that is not in its list, across courses and years', () => {
    expect(selectExcludedFromClassIds({ BD: ['1LEIC01'] }, courseUnits, occurrences, classes)).toEqual([2, 3, 4])
  })

  it('leaves classes of acronyms that are not filtered alone', () => {
    expect(selectExcludedFromClassIds({ COMP: ['1LEIC01'] }, courseUnits, occurrences, classes)).toEqual([])
  })

  it('excludes a whole acronym when its list is empty', () => {
    expect(selectExcludedFromClassIds({ COMP: [] }, courseUnits, occurrences, classes)).toEqual([5])
  })

  it('ignores classes whose (occurrence id, year) has no matching occurrence', () => {
    const orphan = { id: 9, name: 'X', occurrenceId: 587177, occurrenceYear: 2023 }

    expect(selectExcludedFromClassIds({ BD: ['1LEIC01'] }, courseUnits, occurrences, [orphan])).toEqual([])
  })
})
