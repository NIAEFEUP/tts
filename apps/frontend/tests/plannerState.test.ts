import { describe, expect, it } from 'bun:test'

import {
  createPlannerState,
  hasPlannerData,
  reconcilePlannerDraft,
  serializePlannerState,
  type LocalPlannerDraft,
  type PlannerState,
} from '../src/api/plannerState'

const plannerState: PlannerState = {
  selectedOption: 1,
  options: [
    {
      id: 0,
      name: 'Horário personalizado',
      course_options: [
        {
          course_id: 24,
          picked_class_id: 12,
          locked: true,
          filteredTeachers: [3],
          hide: [],
        },
      ],
    },
  ],
  pickedCourses: [
    {
      id: 24,
      occurrenceYear: 2026,
      course: 1,
      course_unit_year: 1,
      course_unit_id: 24,
      ects: 6,
      acronym: 'UC',
      name: 'Unidade curricular',
      url: '',
      hash: 'hash',
    },
  ],
}

const localDraft = (updatedAt: string, overrides: Partial<LocalPlannerDraft> = {}): LocalPlannerDraft => ({
  state: plannerState,
  updatedAt,
  deleted: false,
  ...overrides,
})

describe('planner state reconciliation', () => {
  it('serializes planner fields without icons or fetched class catalog data', () => {
    const state = createPlannerState(
      plannerState.selectedOption,
      [{ ...plannerState.options[0], icon: 'generated-avatar' }],
      [
        {
          ...plannerState.pickedCourses[0],
          classes: [{ id: 12, name: 'Turma', filteredTeachers: [], slots: [] }],
        },
      ],
    )
    const serialized = serializePlannerState(state)

    expect(serialized).not.toContain('generated-avatar')
    expect(serialized).not.toContain('"classes"')
    expect(JSON.parse(serialized)).toEqual(plannerState)
  })

  it('uploads a local draft when the backend has no row yet', async () => {
    const saved: string[] = []
    const result = await reconcilePlannerDraft(localDraft('2026-01-02T00:00:00.000Z'), null, {
      save: async (state) => {
        saved.push(state)
        return { state, updatedAt: '2026-01-03T00:00:00.000Z' }
      },
      clear: async () => {},
    })

    expect(saved).toEqual([serializePlannerState(plannerState)])
    expect(result?.updatedAt).toBe('2026-01-03T00:00:00.000Z')
  })

  it('leaves the normal empty planner when the backend has no row and there is no local draft', async () => {
    let saved = false
    const result = await reconcilePlannerDraft(null, null, {
      save: async (state) => {
        saved = true
        return { state, updatedAt: '' }
      },
      clear: async () => {},
    })

    expect(result).toBeNull()
    expect(saved).toBe(false)
  })

  it('uses the newer timestamp when reconciling local and backend drafts', async () => {
    const save = async (state: string) => ({ state, updatedAt: '2026-01-04T00:00:00.000Z' })
    const remoteState: PlannerState = {
      ...plannerState,
      selectedOption: 0,
      options: [{ ...plannerState.options[0], name: 'Horário remoto' }],
    }
    const remote = { state: serializePlannerState(remoteState), updatedAt: '2026-01-03T00:00:00.000Z' }
    const localWins = await reconcilePlannerDraft(localDraft('2026-01-04T00:00:00.000Z'), remote, {
      save,
      clear: async () => {},
    })
    const remoteWins = await reconcilePlannerDraft(localDraft('2026-01-02T00:00:00.000Z'), remote, {
      save,
      clear: async () => {},
    })

    expect(localWins?.updatedAt).toBe('2026-01-04T00:00:00.000Z')
    expect(remoteWins?.updatedAt).toBe(remote.updatedAt)
    expect(remoteWins?.state).toEqual(remoteState)
  })

  it('retries a local clear tombstone instead of restoring the remote draft', async () => {
    let cleared = false
    const result = await reconcilePlannerDraft(
      localDraft('2026-01-04T00:00:00.000Z', { deleted: true }),
      { state: serializePlannerState(plannerState), updatedAt: '2026-01-03T00:00:00.000Z' },
      {
        save: async (state) => ({ state, updatedAt: '' }),
        clear: async () => {
          cleared = true
        },
      },
    )

    expect(cleared).toBe(true)
    expect(result?.deleted).toBe(true)
  })

  it('keeps the local draft intact when migration fails', async () => {
    const local = localDraft('2026-01-02T00:00:00.000Z')

    await expect(
      reconcilePlannerDraft(local, null, {
        save: async () => {
          throw new Error('offline')
        },
        clear: async () => {},
      }),
    ).rejects.toThrow('offline')
    expect(local.state).toEqual(plannerState)
    expect(hasPlannerData(local.state)).toBe(true)
  })

  it('keeps a local clear tombstone when the backend delete fails', async () => {
    const local = localDraft('2026-01-04T00:00:00.000Z', { deleted: true })

    await expect(
      reconcilePlannerDraft(local, null, {
        save: async (state) => ({ state, updatedAt: '' }),
        clear: async () => {
          throw new Error('offline')
        },
      }),
    ).rejects.toThrow('offline')
    expect(local.deleted).toBe(true)
  })
})
