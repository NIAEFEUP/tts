import type { PlannerState, PlannerStateRepository } from '@/domain/ports/planner-state.repository'
import type { ActiveTerm } from '@/domain/ports/settings.repository'

export type GetPlannerStateResult = { kind: 'ok'; plannerState: PlannerState } | { kind: 'not-found'; year: number }

/**
 * The signed-in student's planner state for `year`, or for the year of the
 * active term when `year` is omitted. The year never comes from the clock, so
 * it always matches the term the frontend reads from `GET /v1/config`.
 */
export function createGetPlannerState(deps: {
  plannerStates: PlannerStateRepository
  getActiveTerm: () => Promise<ActiveTerm>
}) {
  return async function getPlannerState(userId: string, year?: number): Promise<GetPlannerStateResult> {
    const academicYear = year ?? (await deps.getActiveTerm()).year
    const plannerState = await deps.plannerStates.find(userId, academicYear)

    return plannerState ? { kind: 'ok', plannerState } : { kind: 'not-found', year: academicYear }
  }
}
