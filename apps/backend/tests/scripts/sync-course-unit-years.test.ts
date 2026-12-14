import { describe, expect, it } from 'bun:test'

import {
  planYearRepair,
  type YearRepairDbOccurrence,
  type YearRepairDbUnit,
  type YearRepairFixtureOccurrence,
  type YearRepairFixtureUnit,
} from '@/scripts/sync-course-unit-years-core'

const fixtureUnit = (overrides: Partial<YearRepairFixtureUnit> = {}): YearRepairFixtureUnit => ({
  key: 'unit-22841-100',
  courseId: 22841,
  acronym: 'BD',
  courseUnitYear: 2,
  sigarraUcId: 100,
  ...overrides,
})

const dbUnit = (overrides: Partial<YearRepairDbUnit> = {}): YearRepairDbUnit => ({
  id: 7,
  courseId: 22841,
  acronym: 'BD',
  courseUnitYear: 1,
  sigarraUcId: 100,
  ...overrides,
})

const fixtureOccurrence = (overrides: Partial<YearRepairFixtureOccurrence> = {}): YearRepairFixtureOccurrence => ({
  id: 500,
  year: 2026,
  courseUnitKey: 'unit-22841-100',
  courseId: 22841,
  ...overrides,
})

const dbOccurrence = (overrides: Partial<YearRepairDbOccurrence> = {}): YearRepairDbOccurrence => ({
  id: 500,
  year: 2026,
  courseUnitId: 7,
  ...overrides,
})

describe('catalog year repair planning', () => {
  it('matches by the fixture sigarraUcId even when several rows share the acronym', () => {
    const plan = planYearRepair({
      units: [
        fixtureUnit({ key: 'unit-22841-100', sigarraUcId: 100, courseUnitYear: 2 }),
        fixtureUnit({ key: 'unit-22841-200', sigarraUcId: 200, courseUnitYear: 2 }),
      ],
      occurrences: [],
      rows: [
        dbUnit({ id: 7, sigarraUcId: 100, courseUnitYear: 1 }),
        dbUnit({ id: 8, sigarraUcId: 200, courseUnitYear: 2 }),
      ],
      dbOccurrences: [],
    })

    expect(plan).toEqual({
      updates: [{ id: 7, year: 2 }],
      alreadyCorrect: 1,
      unmatched: [],
      conflicts: [],
    })
  })

  it('resolves legacy rows without a sigarraUcId by surviving occurrence identity', () => {
    const plan = planYearRepair({
      units: [
        fixtureUnit({ key: 'unit-22841-100', sigarraUcId: 100, courseUnitYear: 2 }),
        fixtureUnit({ key: 'unit-22841-200', sigarraUcId: 200, courseUnitYear: 3 }),
      ],
      occurrences: [
        fixtureOccurrence({ id: 500, courseUnitKey: 'unit-22841-100' }),
        fixtureOccurrence({ id: 600, courseUnitKey: 'unit-22841-200' }),
      ],
      rows: [
        dbUnit({ id: 7, sigarraUcId: null, courseUnitYear: 1 }),
        dbUnit({ id: 8, sigarraUcId: null, courseUnitYear: 1 }),
      ],
      dbOccurrences: [dbOccurrence({ id: 500, courseUnitId: 7 }), dbOccurrence({ id: 600, courseUnitId: 8 })],
    })

    expect(plan).toEqual({
      updates: [
        { id: 7, year: 2 },
        { id: 8, year: 3 },
      ],
      alreadyCorrect: 0,
      unmatched: [],
      conflicts: [],
    })
  })

  it('leaves conflicting rows untouched without dropping unrelated repairs', () => {
    const plan = planYearRepair({
      units: [
        fixtureUnit({ key: 'unit-22841-100', sigarraUcId: 100, acronym: 'BD', courseUnitYear: 2 }),
        fixtureUnit({
          key: 'unit-22841-300',
          courseId: 22841,
          sigarraUcId: 300,
          acronym: 'IPC',
          courseUnitYear: 2,
        }),
      ],
      occurrences: [
        fixtureOccurrence({ id: 500, courseUnitKey: 'unit-22841-100' }),
        fixtureOccurrence({ id: 600, courseUnitKey: 'unit-22841-100' }),
      ],
      rows: [
        dbUnit({ id: 7, acronym: 'BD', sigarraUcId: null, courseUnitYear: 1 }),
        dbUnit({ id: 8, acronym: 'BD', sigarraUcId: null, courseUnitYear: 1 }),
        dbUnit({ id: 9, acronym: 'IPC', sigarraUcId: 300, courseUnitYear: 1 }),
      ],
      dbOccurrences: [dbOccurrence({ id: 500, courseUnitId: 7 }), dbOccurrence({ id: 600, courseUnitId: 8 })],
    })

    expect(plan.updates).toEqual([{ id: 9, year: 2 }])
    expect(plan.alreadyCorrect).toBe(0)
    expect(plan.unmatched).toEqual([])
    expect(plan.conflicts).toHaveLength(1)
    expect(plan.conflicts[0]).toContain('rows 7, 8')
  })

  it('keeps the one-to-one natural-key fallback for rows with no occurrences and no id', () => {
    const plan = planYearRepair({
      units: [fixtureUnit()],
      occurrences: [],
      rows: [dbUnit({ sigarraUcId: null, courseUnitYear: 1 })],
      dbOccurrences: [],
    })

    expect(plan).toEqual({
      updates: [{ id: 7, year: 2 }],
      alreadyCorrect: 0,
      unmatched: [],
      conflicts: [],
    })
  })

  it('reports multiple fixture units claiming one row as a conflict without updating it', () => {
    const plan = planYearRepair({
      units: [
        fixtureUnit({ key: 'unit-22841-100', sigarraUcId: 100, courseUnitYear: 2 }),
        fixtureUnit({ key: 'unit-22841-200', sigarraUcId: 200, courseUnitYear: 3 }),
      ],
      occurrences: [],
      rows: [dbUnit({ sigarraUcId: null, courseUnitYear: 1 })],
      dbOccurrences: [],
    })

    expect(plan.updates).toEqual([])
    expect(plan.alreadyCorrect).toBe(0)
    expect(plan.conflicts).toHaveLength(1)
    expect(plan.conflicts[0]).toContain('CourseUnit 7 matches multiple fixture units')
  })
})
