import type { PlannerStateRepository } from '@/domain/ports/planner-state.repository'

/** Clears the student's planner state for `year`. Clearing a missing state succeeds. */
export function createDeletePlannerState(deps: { plannerStates: PlannerStateRepository }) {
  return function deletePlannerState(userId: string, year: number): Promise<void> {
    return deps.plannerStates.delete(userId, year)
  }
}
