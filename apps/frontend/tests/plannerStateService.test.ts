import { beforeAll, describe, expect, it, mock } from 'bun:test'

const calls: Array<{ method: string; year: number; body?: { state: string } }> = []
let getResponse: { data?: unknown; error?: unknown } = { data: null }
let putResponse: { data?: unknown; error?: unknown } = { data: null }
let deleteResponse: { data?: unknown; error?: unknown } = {}

const client = {
  v1: {
    users: {
      me: {
        'planner-state': ({ year }: { year: number }) => ({
          get: async () => {
            calls.push({ method: 'GET', year })
            return getResponse
          },
          put: async (body: { state: string }) => {
            calls.push({ method: 'PUT', year, body })
            return putResponse
          },
          delete: async () => {
            calls.push({ method: 'DELETE', year })
            return deleteResponse
          },
        }),
      },
    },
  },
}

mock.module('../src/api/client', () => ({ client, backendUrl: 'http://localhost:3000' }))

type PlannerStateService = (typeof import('../src/api/services/plannerStateService'))['default']
let plannerStateService: PlannerStateService

beforeAll(async () => {
  ;({ default: plannerStateService } = await import('../src/api/services/plannerStateService'))
})

describe('plannerStateService', () => {
  it('loads the requested academic year', async () => {
    const saved = {
      year: 2026,
      state: '{"selectedOption":0,"options":[],"pickedCourses":[]}',
      updatedAt: '2026-12-01T10:00:00Z',
    }
    getResponse = { data: saved }

    await expect(plannerStateService.get(2026)).resolves.toEqual(saved)
    expect(calls[calls.length - 1]).toEqual({ method: 'GET', year: 2026 })
  })

  it('treats planner-state-not-found as an empty planner', async () => {
    getResponse = { error: { value: { error: 'No planner state', code: 'planner-state-not-found' } } }

    await expect(plannerStateService.get(2025)).resolves.toBeNull()
  })

  it('propagates other GET failures without losing their status or error body', async () => {
    const error = { status: 401, value: { error: 'Unauthorized', code: 'unauthorized' } }
    getResponse = { error }

    await expect(plannerStateService.get(2026)).rejects.toBe(error)
  })

  it('saves and deletes only the selected academic year', async () => {
    const saved = { year: 2026, state: '{"options":[]}', updatedAt: '2026-12-02T10:00:00Z' }
    putResponse = { data: saved }
    deleteResponse = {}

    await expect(plannerStateService.save(2026, saved.state)).resolves.toEqual(saved)
    await expect(plannerStateService.clear(2025)).resolves.toBeUndefined()

    expect(calls.slice(-2)).toEqual([
      { method: 'PUT', year: 2026, body: { state: saved.state } },
      { method: 'DELETE', year: 2025 },
    ])
  })
})
