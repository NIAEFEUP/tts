import type {
  AdminEnrollmentOptionDecisionWrite,
  AdminEnrollmentRequestDecision,
  AdminEnrollmentRequestRepository,
} from '@/domain/ports/admin-enrollment-request.repository'
import { isDecidableAdminEnrollmentRequest } from '@/domain/ports/admin-enrollment-request.repository'

export type AdminEnrollmentRequestDecisionResult = AdminEnrollmentRequestDecision

type Decision = 'accept' | 'reject'

function createDecideAdminEnrollmentRequest(deps: { adminEnrollmentRequests: AdminEnrollmentRequestRepository }) {
  return async function decideAdminEnrollmentRequest(
    adminUserId: string,
    requestId: string,
    decision: Decision,
    canDecideAnywhere: boolean,
  ): Promise<AdminEnrollmentRequestDecisionResult> {
    const request = await deps.adminEnrollmentRequests.findByIdForAdmin(requestId)
    if (!request) return { kind: 'not-found' }

    // Scope first, so an admin outside the scope cannot learn the state of the
    // request. Each admin decides the options of the occurrences they manage;
    // a request spanning two scopes is finished by the two admins together.
    // A SUPERUSER may decide anywhere, which keeps orphaned occurrences moving.
    const scopedKeys = canDecideAnywhere
      ? null
      : new Set(
          (await deps.adminEnrollmentRequests.findScopeForAdmin(adminUserId)).map(
            (row) => `${row.occurrenceId}:${row.occurrenceYear}`,
          ),
        )
    const inScope = (option: { occurrence: { id: number; year: number } }) =>
      scopedKeys === null || scopedKeys.has(`${option.occurrence.id}:${option.occurrence.year}`)

    const scopedOptions = request.options.filter(inScope)
    if (scopedOptions.length === 0) return { kind: 'forbidden' }

    if (!isDecidableAdminEnrollmentRequest(request)) return { kind: 'not-pending' }

    // Only the options still waiting are decided; ones another admin already
    // handled stay untouched.
    const targets = scopedOptions.filter((option) => option.adminState === 'UNTREATED')
    if (targets.length === 0) return { kind: 'not-pending' }

    const writes: AdminEnrollmentOptionDecisionWrite[] = []
    for (const option of targets) {
      if (decision === 'reject') {
        writes.push({
          occurrenceId: option.occurrence.id,
          occurrenceYear: option.occurrence.year,
          decision,
          addClassIds: [],
          removeClassIds: [],
        })
        continue
      }

      // Accept: turn the option into the class writes it implies. The classes
      // of an occurrence are loaded once, and the lowest id is chosen so the
      // student sees the course unit once in the schedule.
      const classIds = await deps.adminEnrollmentRequests.findClassIds(option.occurrence.id, option.occurrence.year)

      if (option.enrolling) {
        // Pending but not applicable: nothing changes, and this is not
        // `not-pending`, so the UI can tell the admin why.
        if (classIds.length === 0) return { kind: 'occurrence-has-no-classes' }

        const held = await deps.adminEnrollmentRequests.findEnrolledClassIds(request.userId, classIds)
        const [target] = classIds
        writes.push({
          occurrenceId: option.occurrence.id,
          occurrenceYear: option.occurrence.year,
          decision,
          addClassIds: held.length === 0 && target !== undefined ? [target] : [],
          removeClassIds: [],
        })
      } else {
        writes.push({
          occurrenceId: option.occurrence.id,
          occurrenceYear: option.occurrence.year,
          decision,
          addClassIds: [],
          removeClassIds: classIds,
        })
      }
    }

    return deps.adminEnrollmentRequests.applyDecision({
      requestId,
      userId: request.userId,
      options: writes,
    })
  }
}

export function createAcceptAdminEnrollmentRequest(deps: {
  adminEnrollmentRequests: AdminEnrollmentRequestRepository
}) {
  const decide = createDecideAdminEnrollmentRequest(deps)
  return (
    adminUserId: string,
    requestId: string,
    canDecideAnywhere = false,
  ): Promise<AdminEnrollmentRequestDecisionResult> => decide(adminUserId, requestId, 'accept', canDecideAnywhere)
}

export function createRejectAdminEnrollmentRequest(deps: {
  adminEnrollmentRequests: AdminEnrollmentRequestRepository
}) {
  const decide = createDecideAdminEnrollmentRequest(deps)
  return (
    adminUserId: string,
    requestId: string,
    canDecideAnywhere = false,
  ): Promise<AdminEnrollmentRequestDecisionResult> => decide(adminUserId, requestId, 'reject', canDecideAnywhere)
}
