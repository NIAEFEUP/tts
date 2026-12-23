import { describe, expect, it } from 'bun:test'

import { createCheckTermSchedules } from '@/application/use-cases/config/check-term-schedules'
import type { CatalogOccurrence, OccurrenceSchedule } from '@/domain/ports/catalog-class-sync'

const occurrence = (id: number, semester: 1 | 2, year = 2026): CatalogOccurrence => ({
  id,
  year,
  courseId: 22841,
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
      classNames: ['1LEIC01'],
      professors: [],
    },
  ],
}

describe('check term schedules use case', () => {
  it('checks the occurrences of the requested term and counts published, empty and failed schedules', async () => {
    const requested: Array<{ year: number; courseIds?: readonly number[] }> = []
    const fetched: number[] = []

    const check = createCheckTermSchedules({
      store: {
        listOccurrences: async (input) => {
          requested.push(input)
          return [occurrence(1, 1), occurrence(2, 1), occurrence(3, 1), occurrence(4, 2)]
        },
      },
      source: {
        fetchSchedule: async (target) => {
          fetched.push(target.id)
          if (target.id === 1) return schedule
          if (target.id === 2) return { lessons: [] }
          throw new Error('Sigarra calendar returned 500')
        },
      },
    })

    const result = await check({ year: 2026, semester: 1 })

    expect(requested).toEqual([{ year: 2026 }])
    expect(fetched.sort((a, b) => a - b)).toEqual([1, 2, 3])
    expect(result).toEqual({
      year: 2026,
      semester: 1,
      total: 3,
      withSchedule: 1,
      withoutSchedule: 1,
      failed: 1,
    })
  })

  it('respects the concurrency bound and handles a term with no occurrences', async () => {
    let inFlight = 0
    let peak = 0

    const check = createCheckTermSchedules({
      concurrency: 2,
      store: { listOccurrences: async () => [1, 2, 3, 4, 5].map((id) => occurrence(id, 2)) },
      source: {
        fetchSchedule: async () => {
          inFlight++
          peak = Math.max(peak, inFlight)
          await new Promise((resolve) => setTimeout(resolve, 5))
          inFlight--
          return schedule
        },
      },
    })

    const result = await check({ year: 2026, semester: 2 })
    expect(result).toEqual({
      year: 2026,
      semester: 2,
      total: 5,
      withSchedule: 5,
      withoutSchedule: 0,
      failed: 0,
    })
    expect(peak).toBeLessThanOrEqual(2)

    const empty = createCheckTermSchedules({
      store: { listOccurrences: async () => [] },
      source: { fetchSchedule: async () => schedule },
    })
    expect(await empty({ year: 2027, semester: 1 })).toEqual({
      year: 2027,
      semester: 1,
      total: 0,
      withSchedule: 0,
      withoutSchedule: 0,
      failed: 0,
    })
  })
})
