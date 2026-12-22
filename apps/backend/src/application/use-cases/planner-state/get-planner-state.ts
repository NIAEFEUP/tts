import type { PlannerState, PlannerStateRepository } from '@/domain/ports/planner-state.repository'
import { academicYearAt } from '@/domain/services/academic-year'

export type GetPlannerStateResult = { kind: 'ok'; plannerState: PlannerState } | { kind: 'not-found'; year: number }

/**
 * The signed-in student's planner state for `year`, or for the current
 * academic year when `year` is omitted. `now` is injectable for tests.
 */
export function createGetPlannerState(deps: { plannerStates: PlannerStateRepository; now?: () => number }) {
  const now = deps.now ?? Date.now

  return async function getPlannerState(userId: string, year?: number): Promise<GetPlannerStateResult> {
    const academicYear = year ?? academicYearAt(now())
    const plannerState = await deps.plannerStates.find(userId, academicYear)

    return plannerState ? { kind: 'ok', plannerState } : { kind: 'not-found', year: academicYear }
  }
}
