import type { PlannerState, PlannerStateRepository } from '@/domain/ports/planner-state.repository'

/**
 * Saves the student's planner state for `year`. The state is the frontend's
 * opaque string, stored as sent.
 */
export function createSavePlannerState(deps: { plannerStates: PlannerStateRepository }) {
  return function savePlannerState(userId: string, year: number, state: string): Promise<PlannerState> {
    return deps.plannerStates.save(userId, year, state)
  }
}
