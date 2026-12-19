import { describe, expect, it } from 'bun:test'

import { createSyncCatalogClasses } from '@/application/use-cases/catalog/sync-catalog-classes'
import type {
  CatalogClassSyncStore,
  CatalogClassWriteCounts,
  CatalogOccurrence,
  OccurrenceSchedule,
} from '@/domain/ports/catalog-class-sync'

const occurrence = (id: number, semester: 1 | 2 = 1): CatalogOccurrence => ({
  id,
  year: 2026,
  courseId: 10861,
  semester,
  faculty: 'feup',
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

function leaseStore(overrides: Partial<CatalogClassSyncStore>): CatalogClassSyncStore {
  return {
    listOccurrences: async () => [],
    getSyncState: async () => null,
    claimSync: async () => new Date(0),
    finishSync: async () => new Date(0),
    releaseSync: async () => {},
    applySchedule: async () => counts(1),
    ...overrides,
  }
}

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
      store: leaseStore({
        listOccurrences: async (input) => {
          requested.push(input)
          return [occurrence(1), occurrence(2)]
        },
        applySchedule: async (target) => {
          applied.push(target.id)
          return counts(1)
        },
      }),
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
    const finished: number[] = []

    const sync = createSyncCatalogClasses({
      source: {
        fetchSchedule: async (target) => (target.id === 1 ? { lessons: [] } : schedule),
      },
      store: leaseStore({
        listOccurrences: async () => [occurrence(1), occurrence(2)],
        applySchedule: async (target) => {
          applied.push(target.id)
          return counts(1)
        },
        finishSync: async (id) => {
          finished.push(id)
          return new Date(0)
        },
      }),
    })

    const result = await sync({ year: 2026 })

    expect(applied).toEqual([2])
    expect(finished).toEqual([1])
    expect(result.emptyOccurrenceIds).toEqual([1])
    expect(result.failures).toEqual([])
  })

  it('keeps syncing after an occurrence fails and reports it for a non-zero exit', async () => {
    const applied: number[] = []
    const finished: number[] = []

    const sync = createSyncCatalogClasses({
      source: {
        fetchSchedule: async (target) => {
          if (target.id === 1) throw new Error('Sigarra is down')
          return schedule
        },
      },
      store: leaseStore({
        listOccurrences: async () => [occurrence(1), occurrence(2)],
        applySchedule: async (target) => {
          applied.push(target.id)
          return counts(1)
        },
        finishSync: async (id) => {
          finished.push(id)
          return new Date(0)
        },
      }),
    })

    const result = await sync({ year: 2026 })

    expect(applied).toEqual([2])
    expect(finished).toEqual([1])
    expect(result.failures).toEqual([{ occurrence: occurrence(1), message: 'Sigarra is down' }])
    expect(result.written.classes).toBe(1)
  })

  it('reports a write failure without dropping the counts from earlier occurrences', async () => {
    const sync = createSyncCatalogClasses({
      source: { fetchSchedule: async () => schedule },
      store: leaseStore({
        listOccurrences: async () => [occurrence(1), occurrence(2)],
        applySchedule: async (target) => {
          if (target.id === 2) throw new Error('database is closed')
          return counts(1)
        },
      }),
    })

    const result = await sync({ year: 2026 })

    expect(result.written.classes).toBe(1)
    expect(result.failures).toEqual([{ occurrence: occurrence(2), message: 'database is closed' }])
  })

  it('does nothing when the year has no supported occurrences', async () => {
    const sync = createSyncCatalogClasses({
      source: { fetchSchedule: async () => schedule },
      store: leaseStore({
        listOccurrences: async () => [],
        applySchedule: async () => counts(1),
      }),
    })

    const result = await sync({ year: 1999 })

    expect(result.occurrenceCount).toBe(0)
    expect(result.written.classes).toBe(0)
  })

  it('claims the lease before fetching, fences apply with it and releases it after', async () => {
    const events: string[] = []
    let claimedUntil: Date | undefined
    let requestedLeaseMs = 0

    const sync = createSyncCatalogClasses({
      source: {
        fetchSchedule: async () => {
          events.push('fetch')
          return schedule
        },
      },
      store: leaseStore({
        listOccurrences: async () => [occurrence(1)],
        claimSync: async (_id, _year, leaseMs) => {
          requestedLeaseMs = leaseMs
          claimedUntil = new Date('2099-01-01T00:00:00.000Z')
          events.push('claim')
          return claimedUntil
        },
        applySchedule: async (_target, _schedule, options) => {
          events.push(`apply:${options?.lockedUntil === claimedUntil}`)
          return counts(1)
        },
        releaseSync: async (_id, _year, lockedUntil) => {
          events.push(`release:${lockedUntil === claimedUntil}`)
        },
      }),
    })

    const result = await sync({ year: 2026 })

    expect(result.failures).toEqual([])
    expect(requestedLeaseMs).toBe(2 * 60 * 1000)
    expect(events).toEqual(['claim', 'fetch', 'apply:true', 'release:true'])
  })

  it('skips an occurrence without fetching when another worker holds the lease', async () => {
    let fetched = false
    let applied = false

    const sync = createSyncCatalogClasses({
      source: {
        fetchSchedule: async () => {
          fetched = true
          return schedule
        },
      },
      store: leaseStore({
        listOccurrences: async () => [occurrence(1)],
        claimSync: async () => null,
        applySchedule: async () => {
          applied = true
          return counts(1)
        },
      }),
    })

    const result = await sync({ year: 2026 })

    expect(fetched).toBe(false)
    expect(applied).toBe(false)
    expect(result.failures).toEqual([
      { occurrence: occurrence(1), message: 'Class sync lease is already held by another worker' },
    ])
  })
})
