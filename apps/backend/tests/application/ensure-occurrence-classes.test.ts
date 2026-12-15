import { describe, expect, it } from 'bun:test'

import {
  createEnsureOccurrenceClasses,
  type EnsureOccurrenceClasses,
} from '@/application/use-cases/catalog/ensure-occurrence-classes'
import type {
  CatalogClassSource,
  CatalogClassSyncState,
  CatalogClassSyncStore,
  CatalogClassWriteCounts,
  CatalogOccurrence,
  OccurrenceSchedule,
} from '@/domain/ports/catalog-class-sync'

const OCCURRENCE: CatalogOccurrence = { id: 587177, year: 2025, courseId: 22841, semester: 1 }
const NOW = new Date('2026-12-15T12:00:00.000Z')
const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000

const SCHEDULE: OccurrenceSchedule = {
  lessons: [
    {
      id: 901,
      lessonType: 'TP',
      dayOfWeek: 2,
      startMinute: 540,
      durationMin: 120,
      location: 'B108',
      classNames: ['1LEIC01'],
      professors: [],
    },
  ],
}

const ZERO_COUNTS: CatalogClassWriteCounts = {
  classes: 0,
  slots: 0,
  updatedSlots: 0,
  professors: 0,
  updatedProfessors: 0,
  slotClasses: 0,
  slotProfessors: 0,
  removedSlots: 0,
  removedSlotClasses: 0,
  removedSlotProfessors: 0,
}

function state(overrides: Partial<CatalogClassSyncState> = {}): CatalogClassSyncState {
  return {
    occurrence: OCCURRENCE,
    classesSyncedAt: null,
    classesSyncAttemptedAt: null,
    classesSyncLockedUntil: null,
    ...overrides,
  }
}

function createFakeStore(
  options: {
    initial?: CatalogClassSyncState | null
    getSyncState?: (id: number, year: number) => Promise<CatalogClassSyncState | null>
    claimSync?: (id: number, year: number, lockedUntil: Date) => Promise<boolean>
    finishSync?: (id: number, year: number, lockedUntil: Date, attemptedAt: Date) => Promise<void>
    releaseSync?: (id: number, year: number, lockedUntil: Date) => Promise<void>
    applySchedule?: (
      occurrence: CatalogOccurrence,
      schedule: OccurrenceSchedule,
      options?: { lockedUntil?: Date },
    ) => Promise<CatalogClassWriteCounts>
  } = {},
) {
  const initial = options.initial === undefined ? state() : options.initial
  let current = initial
  const calls = {
    getSyncState: [] as Array<{ id: number; year: number }>,
    claim: [] as Array<{ id: number; year: number; lockedUntil: Date }>,
    finish: [] as Array<{ id: number; year: number; lockedUntil: Date; attemptedAt: Date }>,
    release: [] as Array<{ id: number; year: number; lockedUntil: Date }>,
    apply: [] as Array<{
      occurrence: CatalogOccurrence
      schedule: OccurrenceSchedule
      lockedUntil?: Date
    }>,
  }

  const store: CatalogClassSyncStore = {
    async listOccurrences() {
      return []
    },
    async getSyncState(id, year) {
      calls.getSyncState.push({ id, year })
      if (options.getSyncState) return options.getSyncState(id, year)
      if (!current || current.occurrence.id !== id || current.occurrence.year !== year) return null
      return { ...current }
    },
    async claimSync(id, year, lockedUntil) {
      calls.claim.push({ id, year, lockedUntil })
      if (options.claimSync) return options.claimSync(id, year, lockedUntil)
      if (current) current = { ...current, classesSyncLockedUntil: lockedUntil }
      return true
    },
    async finishSync(id, year, lockedUntil, attemptedAt) {
      calls.finish.push({ id, year, lockedUntil, attemptedAt })
      if (options.finishSync) await options.finishSync(id, year, lockedUntil, attemptedAt)
      else if (current) current = { ...current, classesSyncAttemptedAt: attemptedAt, classesSyncLockedUntil: null }
    },
    async releaseSync(id, year, lockedUntil) {
      calls.release.push({ id, year, lockedUntil })
      if (options.releaseSync) await options.releaseSync(id, year, lockedUntil)
      else if (current) current = { ...current, classesSyncLockedUntil: null }
    },
    async applySchedule(occurrence, schedule, applyOptions) {
      calls.apply.push({ occurrence, schedule, lockedUntil: applyOptions?.lockedUntil })
      if (options.applySchedule) return options.applySchedule(occurrence, schedule, applyOptions)
      if (current) current = { ...current, classesSyncedAt: NOW, classesSyncAttemptedAt: NOW }
      return { ...ZERO_COUNTS }
    },
  }

  return { store, calls }
}

function createSource(fetchSchedule: CatalogClassSource['fetchSchedule'] = async () => SCHEDULE): {
  source: CatalogClassSource
  calls: CatalogOccurrence[]
} {
  const calls: CatalogOccurrence[] = []
  return {
    source: {
      fetchSchedule: async (occurrence) => {
        calls.push(occurrence)
        return fetchSchedule(occurrence)
      },
    },
    calls,
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createUseCase(
  source: CatalogClassSource,
  store: CatalogClassSyncStore,
  overrides: Partial<Parameters<typeof createEnsureOccurrenceClasses>[0]> = {},
): EnsureOccurrenceClasses {
  return createEnsureOccurrenceClasses({
    source,
    store,
    ttlMinutes: 360,
    retryMinutes: 5,
    now: () => NOW,
    ...overrides,
  })
}

describe('ensure occurrence classes use case', () => {
  it('returns fresh within the TTL without fetching Sigarra', async () => {
    const syncedAt = new Date(NOW.getTime() - HOUR_MS)
    const { store, calls } = createFakeStore({ initial: state({ classesSyncedAt: syncedAt }) })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'fresh', classesSyncedAt: syncedAt })
    expect(fetched).toEqual([])
    expect(calls.claim).toEqual([])
    expect(calls.apply).toEqual([])
  })

  it('fetches, applies with the lease and releases a stale occurrence', async () => {
    const syncedAt = new Date(NOW.getTime() - 7 * HOUR_MS)
    const { store, calls } = createFakeStore({ initial: state({ classesSyncedAt: syncedAt }) })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store)
    const lockedUntil = new Date(NOW.getTime() + 2 * MINUTE_MS)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'refreshed', classesSyncedAt: NOW })
    expect(fetched).toEqual([OCCURRENCE])
    expect(calls.claim).toEqual([{ id: OCCURRENCE.id, year: OCCURRENCE.year, lockedUntil }])
    expect(calls.apply).toEqual([{ occurrence: OCCURRENCE, schedule: SCHEDULE, lockedUntil }])
    expect(calls.finish).toEqual([])
    expect(calls.release).toEqual([{ id: OCCURRENCE.id, year: OCCURRENCE.year, lockedUntil }])
  })

  it('collapses concurrent callers in the same instance into one fetch', async () => {
    const { store, calls } = createFakeStore()
    let fetchCount = 0
    const source: CatalogClassSource = {
      async fetchSchedule() {
        fetchCount++
        await Promise.resolve()
        return SCHEDULE
      },
    }
    const ensure = createUseCase(source, store)

    const [first, second] = await Promise.all([
      ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year }),
      ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year }),
    ])

    expect(first).toEqual({ status: 'refreshed', classesSyncedAt: NOW })
    expect(second).toBe(first)
    expect(fetchCount).toBe(1)
    expect(calls.claim).toHaveLength(1)
    expect(calls.apply).toHaveLength(1)
  })

  it('returns busy without fetching when another worker holds the lease', async () => {
    const { store, calls } = createFakeStore({ claimSync: async () => false })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'busy' })
    expect(fetched).toEqual([])
    expect(calls.apply).toEqual([])
    expect(calls.finish).toEqual([])
  })

  it('releases the lease and skips fetching when a double-check finds fresh state', async () => {
    const freshAt = new Date(NOW.getTime() - MINUTE_MS)
    let reads = 0
    const { store, calls } = createFakeStore({
      getSyncState: async () => {
        reads++
        return reads === 1 ? state() : state({ classesSyncedAt: freshAt })
      },
    })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store)
    const lockedUntil = new Date(NOW.getTime() + 2 * MINUTE_MS)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'fresh', classesSyncedAt: freshAt })
    expect(fetched).toEqual([])
    expect(calls.finish).toEqual([])
    expect(calls.release).toEqual([{ id: OCCURRENCE.id, year: OCCURRENCE.year, lockedUntil }])
  })

  it('releases the lease and backs off when a double-check finds a recent attempt', async () => {
    const attemptedAt = new Date(NOW.getTime() - MINUTE_MS)
    let reads = 0
    const { store, calls } = createFakeStore({
      getSyncState: async () => {
        reads++
        return reads === 1
          ? state()
          : state({ classesSyncedAt: new Date(NOW.getTime() - 7 * HOUR_MS), classesSyncAttemptedAt: attemptedAt })
      },
    })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store)
    const lockedUntil = new Date(NOW.getTime() + 2 * MINUTE_MS)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'backoff', attemptedAt })
    expect(fetched).toEqual([])
    expect(calls.finish).toEqual([])
    expect(calls.release).toEqual([{ id: OCCURRENCE.id, year: OCCURRENCE.year, lockedUntil }])
  })

  it('records the attempt without applying or changing the hash when Sigarra returns no lessons', async () => {
    const { store, calls } = createFakeStore()
    const { source } = createSource(async () => ({ lessons: [] }))
    const ensure = createUseCase(source, store)
    const lockedUntil = new Date(NOW.getTime() + 2 * MINUTE_MS)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'empty', attemptedAt: NOW })
    expect(calls.apply).toEqual([])
    expect(calls.finish).toEqual([{ id: OCCURRENCE.id, year: OCCURRENCE.year, lockedUntil, attemptedAt: NOW }])
  })

  it('returns the stored DB timestamp after a successful apply instead of the app clock', async () => {
    const storedAt = new Date(NOW.getTime() + 5_000)
    let reads = 0
    const { store, calls } = createFakeStore({
      getSyncState: async () => {
        reads++
        return reads === 1 ? state() : reads === 2 ? state() : state({ classesSyncedAt: storedAt })
      },
    })
    const { source } = createSource()
    const ensure = createUseCase(source, store)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'refreshed', classesSyncedAt: storedAt })
    expect(calls.finish).toEqual([])
    expect(calls.release).toHaveLength(1)
  })

  it('records the attempt and logs when the Sigarra fetch fails', async () => {
    const warnings: string[] = []
    const { store, calls } = createFakeStore()
    const { source } = createSource(async () => {
      throw new Error('Sigarra is down')
    })
    const ensure = createUseCase(source, store, {
      log: { warn: (message) => warnings.push(String(message)) },
    })
    const lockedUntil = new Date(NOW.getTime() + 2 * MINUTE_MS)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.error.message).toBe('Sigarra is down')
    expect(calls.apply).toEqual([])
    expect(calls.finish).toEqual([{ id: OCCURRENCE.id, year: OCCURRENCE.year, lockedUntil, attemptedAt: NOW }])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Sigarra is down')
  })

  it('records the attempt and logs when applying the schedule fails', async () => {
    const warnings: string[] = []
    const { store, calls } = createFakeStore({
      applySchedule: async () => {
        throw new Error('database is closed')
      },
    })
    const { source } = createSource()
    const ensure = createUseCase(source, store, {
      log: { warn: (message) => warnings.push(String(message)) },
    })
    const lockedUntil = new Date(NOW.getTime() + 2 * MINUTE_MS)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.error.message).toBe('database is closed')
    expect(calls.apply).toHaveLength(1)
    expect(calls.finish).toEqual([{ id: OCCURRENCE.id, year: OCCURRENCE.year, lockedUntil, attemptedAt: NOW }])
    expect(warnings).toHaveLength(1)
  })

  it('backs off after a failed or empty attempt within the retry window', async () => {
    const attemptedAt = new Date(NOW.getTime() - MINUTE_MS)
    const oldSuccess = new Date(NOW.getTime() - 7 * HOUR_MS)

    for (const classesSyncedAt of [null, oldSuccess]) {
      const { store, calls } = createFakeStore({
        initial: state({ classesSyncedAt, classesSyncAttemptedAt: attemptedAt }),
      })
      const { source, calls: fetched } = createSource()
      const ensure = createUseCase(source, store)

      const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

      expect(result).toEqual({ status: 'backoff', attemptedAt })
      expect(fetched).toEqual([])
      expect(calls.claim).toEqual([])
    }
  })

  it('fetches again once the retry window has passed', async () => {
    const attemptedAt = new Date(NOW.getTime() - 6 * MINUTE_MS)
    const { store, calls } = createFakeStore({
      initial: state({ classesSyncedAt: new Date(NOW.getTime() - 7 * HOUR_MS), classesSyncAttemptedAt: attemptedAt }),
    })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'refreshed', classesSyncedAt: NOW })
    expect(fetched).toHaveLength(1)
    expect(calls.release).toHaveLength(1)
  })

  it('returns missing when the occurrence does not exist', async () => {
    const { store, calls } = createFakeStore({ initial: null })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store)

    const result = await ensure({ id: 99999, year: 2025 })

    expect(result).toEqual({ status: 'missing' })
    expect(fetched).toEqual([])
    expect(calls.claim).toEqual([])
  })

  it('bounds concurrent Sigarra fetches with the global semaphore', async () => {
    const firstOccurrence = { ...OCCURRENCE, id: 1, year: 2026 }
    const secondOccurrence = { ...OCCURRENCE, id: 2, year: 2026 }
    const states = new Map<number, CatalogClassSyncState>([
      [1, state({ occurrence: firstOccurrence })],
      [2, state({ occurrence: secondOccurrence })],
    ])
    const { store } = createFakeStore({ getSyncState: async (id) => states.get(id) ?? null })
    const started: Array<{ id: number; resolve: (schedule: OccurrenceSchedule) => void }> = []
    const source: CatalogClassSource = {
      fetchSchedule: (occurrence) =>
        new Promise((resolve) => {
          started.push({ id: occurrence.id, resolve })
        }),
    }
    const ensure = createUseCase(source, store, { maxConcurrent: 1 })

    const first = ensure({ id: firstOccurrence.id, year: firstOccurrence.year })
    const second = ensure({ id: secondOccurrence.id, year: secondOccurrence.year })
    await tick()
    expect(started.map((entry) => entry.id)).toEqual([1])

    started[0]!.resolve(SCHEDULE)
    await tick()
    expect(started.map((entry) => entry.id)).toEqual([1, 2])

    started[1]!.resolve(SCHEDULE)
    const results = await Promise.all([first, second])
    expect(results).toEqual([
      { status: 'refreshed', classesSyncedAt: NOW },
      { status: 'refreshed', classesSyncedAt: NOW },
    ])
  })

  it('returns failed instead of throwing when reading the sync state fails', async () => {
    const warnings: string[] = []
    const { store, calls } = createFakeStore({
      getSyncState: async () => {
        throw new Error('database is unreachable')
      },
    })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store, { log: { warn: (message) => warnings.push(String(message)) } })

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.error.message).toBe('database is unreachable')
    expect(fetched).toEqual([])
    expect(calls.claim).toEqual([])
    expect(warnings).toHaveLength(1)
  })

  it('returns failed instead of throwing when claiming the lease fails', async () => {
    const warnings: string[] = []
    const { store, calls } = createFakeStore({
      claimSync: async () => {
        throw new Error('claim failed')
      },
    })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store, { log: { warn: (message) => warnings.push(String(message)) } })

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.error.message).toBe('claim failed')
    expect(fetched).toEqual([])
    expect(calls.claim).toHaveLength(1)
    expect(calls.release).toEqual([])
    expect(warnings).toHaveLength(1)
  })

  it('releases the lease and returns failed when the post-claim read fails', async () => {
    const warnings: string[] = []
    let reads = 0
    const { store, calls } = createFakeStore({
      getSyncState: async () => {
        reads++
        if (reads === 2) throw new Error('post-claim read failed')
        return state()
      },
    })
    const { source, calls: fetched } = createSource()
    const ensure = createUseCase(source, store, { log: { warn: (message) => warnings.push(String(message)) } })
    const lockedUntil = new Date(NOW.getTime() + 2 * MINUTE_MS)

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.error.message).toBe('post-claim read failed')
    expect(fetched).toEqual([])
    expect(calls.finish).toEqual([])
    expect(calls.release).toEqual([{ id: OCCURRENCE.id, year: OCCURRENCE.year, lockedUntil }])
    expect(warnings).toHaveLength(1)
  })

  it('logs and swallows finishSync failures on empty timetables so the lease can expire on its own', async () => {
    const warnings: string[] = []
    const { store } = createFakeStore({
      finishSync: async () => {
        throw new Error('finish failed')
      },
    })
    const { source } = createSource(async () => ({ lessons: [] }))
    const ensure = createUseCase(source, store, {
      log: { warn: (message) => warnings.push(String(message)) },
    })

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'empty', attemptedAt: NOW })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('finish failed')
  })

  it('logs and swallows releaseSync failures so the lease can expire on its own', async () => {
    const warnings: string[] = []
    const { store } = createFakeStore({
      releaseSync: async () => {
        throw new Error('lease update failed')
      },
    })
    const { source } = createSource()
    const ensure = createUseCase(source, store, {
      log: { warn: (message) => warnings.push(String(message)) },
    })

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'refreshed', classesSyncedAt: NOW })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('lease update failed')
  })

  it('logs and swallows releaseSync failures on the post-claim double-check', async () => {
    const warnings: string[] = []
    const freshAt = new Date(NOW.getTime() - MINUTE_MS)
    let reads = 0
    const { store } = createFakeStore({
      getSyncState: async () => {
        reads++
        return reads === 1 ? state() : state({ classesSyncedAt: freshAt })
      },
      releaseSync: async () => {
        throw new Error('release failed')
      },
    })
    const { source } = createSource()
    const ensure = createUseCase(source, store, {
      log: { warn: (message) => warnings.push(String(message)) },
    })

    const result = await ensure({ id: OCCURRENCE.id, year: OCCURRENCE.year })

    expect(result).toEqual({ status: 'fresh', classesSyncedAt: freshAt })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('release failed')
  })
})
