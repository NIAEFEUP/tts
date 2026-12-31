import { client, backendUrl } from '@/api/client'
import { readEdenError } from '@/api/errors'

export type SavedPlannerState = {
  year: number
  state: string
  updatedAt: string
}

const get = async (year: number): Promise<SavedPlannerState | null> => {
  const { data, error } = await client.v1.users.me['planner-state']({ year }).get()
  if (error) {
    if (readEdenError(error)?.code === 'planner-state-not-found') return null
    throw error
  }
  return data
}

const save = async (year: number, state: string): Promise<SavedPlannerState> => {
  const { data, error } = await client.v1.users.me['planner-state']({ year }).put({ state })
  if (error) throw error
  return data
}

const clear = async (year: number): Promise<void> => {
  const { error } = await client.v1.users.me['planner-state']({ year }).delete()
  if (error) throw error
}

const saveOnPageHide = async (year: number, state: string): Promise<SavedPlannerState> => {
  const response = await fetch(`${backendUrl}/v1/users/me/planner-state/${year}`, {
    method: 'PUT',
    credentials: 'include',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
  })

  if (!response.ok) throw new Error(`Planner state flush failed (${response.status})`)

  const saved: unknown = await response.json()
  if (
    typeof saved !== 'object' ||
    saved === null ||
    !('year' in saved) ||
    !('state' in saved) ||
    !('updatedAt' in saved) ||
    typeof saved.year !== 'number' ||
    typeof saved.state !== 'string' ||
    typeof saved.updatedAt !== 'string'
  ) {
    throw new Error('Planner state flush returned an invalid response')
  }

  return { year: saved.year, state: saved.state, updatedAt: saved.updatedAt }
}

const clearOnPageHide = async (year: number): Promise<void> => {
  const response = await fetch(`${backendUrl}/v1/users/me/planner-state/${year}`, {
    method: 'DELETE',
    credentials: 'include',
    keepalive: true,
  })

  if (!response.ok) throw new Error(`Planner state clear failed (${response.status})`)
}

const plannerStateService = { get, save, clear, saveOnPageHide, clearOnPageHide }

export default plannerStateService
