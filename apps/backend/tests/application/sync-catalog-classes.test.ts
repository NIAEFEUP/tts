import { describe, expect, it } from 'bun:test'

import { createSyncCatalogClasses } from '@/application/use-cases/catalog/sync-catalog-classes'
import type { CatalogClassWriteCounts, CatalogOccurrence, OccurrenceSchedule } from '@/domain/ports/catalog-class-sync'

const occurrence = (id: number, semester: 1 | 2 = 1): CatalogOccurrence => ({
  id,
  year: 2026,
  courseId: 10861,
  semester,
})

const schedule: OccurrenceSchedule = {
  lessons: [
    {
      id: 1,
      lessonType: 'TP',
      dayOfWeek: 1,
      startMinute: 480,
      durationMin: 120,
      location: 'B101',
      classNames: ['1MESW01'],
      professors: [],
    },
  ],
}

const counts = (classes: number): CatalogClassWriteCounts => ({
  classes,
  slots: classes * 2,
  updatedSlots: 0,
  professors: 0,
  updatedProfessors: 0,
  slotClasses: classes,
  slotProfessors: 0,
  removedSlots: 0,
  removedSlotClasses: 0,
  removedSlotProfessors: 0,
})

describe('sync catalog classes use case', () => {
  it('walks every occurrence of the year and aggregates what was written', async () => {
    const requested: Array<{ year: number; courseIds?: readonly number[] }> = []
    const fetched: number[] = []
    const applied: number[] = []

    const sync = createSyncCatalogClasses({
      source: {
        fetchSchedule: async (target) => {
          fetched.push(target.id)
          return schedule
        },
      },
      store: {
        listOccurrences: async (input) => {
          requested.push(input)
          return [occurrence(1), occurrence(2)]
        },
        applySchedule: async (target) => {
          applied.push(target.id)
          return counts(1)
        },
      },
    })

    const result = await sync({ year: 2026, courseIds: [10861] })

    expect(requested).toEqual([{ year: 2026, courseIds: [10861] }])
    expect(fetched).toEqual([1, 2])
    expect(applied).toEqual([1, 2])
    expect(result).toEqual({
      occurrenceCount: 2,
      emptyOccurrenceIds: [],
      written: {
        classes: 2,
        slots: 4,
        updatedSlots: 0,
        professors: 0,
        updatedProfessors: 0,
        slotClasses: 2,
        slotProfessors: 0,
        removedSlots: 0,
        removedSlotClasses: 0,
        removedSlotProfessors: 0,
      },
      failures: [],
    })
  })

  it('reports occurrences Sigarra answered with no lessons without writing them', async () => {
    const applied: number[] = []

    const sync = createSyncCatalogClasses({
      source: {
        fetchSchedule: async (target) => (target.id === 1 ? { lessons: [] } : schedule),
      },
      store: {
        listOccurrences: async () => [occurrence(1), occurrence(2)],
        applySchedule: async (target) => {
          applied.push(target.id)
          return counts(1)
        },
      },
    })

    const result = await sync({ year: 2026 })

    expect(applied).toEqual([2])
    expect(result.emptyOccurrenceIds).toEqual([1])
    expect(result.failures).toEqual([])
  })

  it('keeps syncing after an occurrence fails and reports it for a non-zero exit', async () => {
    const applied: number[] = []

    const sync = createSyncCatalogClasses({
      source: {
        fetchSchedule: async (target) => {
          if (target.id === 1) throw new Error('Sigarra is down')
          return schedule
        },
      },
      store: {
        listOccurrences: async () => [occurrence(1), occurrence(2)],
        applySchedule: async (target) => {
          applied.push(target.id)
          return counts(1)
        },
      },
    })

    const result = await sync({ year: 2026 })

    expect(applied).toEqual([2])
    expect(result.failures).toEqual([{ occurrence: occurrence(1), message: 'Sigarra is down' }])
    expect(result.written.classes).toBe(1)
  })

  it('reports a write failure without dropping the counts from earlier occurrences', async () => {
    const sync = createSyncCatalogClasses({
      source: { fetchSchedule: async () => schedule },
      store: {
        listOccurrences: async () => [occurrence(1), occurrence(2)],
        applySchedule: async (target) => {
          if (target.id === 2) throw new Error('database is closed')
          return counts(1)
        },
      },
    })

    const result = await sync({ year: 2026 })

    expect(result.written.classes).toBe(1)
    expect(result.failures).toEqual([{ occurrence: occurrence(2), message: 'database is closed' }])
  })

  it('does nothing when the year has no supported occurrences', async () => {
    const sync = createSyncCatalogClasses({
      source: { fetchSchedule: async () => schedule },
      store: {
        listOccurrences: async () => [],
        applySchedule: async () => counts(1),
      },
    })

    const result = await sync({ year: 1999 })

    expect(result.occurrenceCount).toBe(0)
    expect(result.written.classes).toBe(0)
  })
})
