import type { EnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type {
  AdminEnrollmentOptionDecisionWrite,
  AdminEnrollmentRequestDecision,
  AdminEnrollmentRequestRepository,
} from '@/domain/ports/admin-enrollment-request.repository'

export type AdminEnrollmentRequestDecisionResult = AdminEnrollmentRequestDecision

type Decision = 'accept' | 'reject'

type DecideDeps = {
  adminEnrollmentRequests: AdminEnrollmentRequestRepository
  ensureEnrollments: EnsureEnrollments
}

function createDecideAdminEnrollmentRequest(deps: DecideDeps) {
  return async function decideAdminEnrollmentRequest(
    adminUserId: string,
    requestId: string,
    decision: Decision,
  ): Promise<AdminEnrollmentRequestDecisionResult> {
    const target = await deps.adminEnrollmentRequests.resolveDecisionTarget(adminUserId, requestId)
    if (target.kind !== 'ok') return target

    const { request, scope } = target
    // Scope first, so an admin outside the scope cannot learn the state of the
    // request. Each admin decides the options of the occurrences they manage;
    // a request spanning two scopes is finished by the two admins together.
    // A SUPERUSER has `scope === null` and may decide anywhere, which keeps
    // orphaned occurrences moving.
    const scopedKeys = scope === null ? null : new Set(scope.map((row) => `${row.occurrenceId}:${row.occurrenceYear}`))
    const inScope = (option: { occurrence: { id: number; year: number } }) =>
      scopedKeys === null || scopedKeys.has(`${option.occurrence.id}:${option.occurrence.year}`)

    // Only the options still waiting are decided; ones another admin already
    // handled stay untouched.
    const targets = request.options.filter((option) => option.adminState === 'UNTREATED' && inScope(option))
    if (targets.length === 0) return { kind: 'not-pending' }

    // Awards only: initialize the student's schedule from Sigarra before
    // planning or applying enrollment changes, so a never-loaded student does
    // not end up with only the requested class. A rejection never touches
    // enrollments and therefore does not sync.
    if (decision === 'accept') {
      const ensured = await deps.ensureEnrollments(request.userId)
      if (ensured.kind === 'missing-classes') {
        // Initializing the whole student schedule can report classes outside
        // this admin's scope. Only reveal missing assignments of occurrences the
        // admin manages; when none are authorized the route answers generically.
        const missing =
          scopedKeys === null
            ? ensured.missing
            : ensured.missing.filter((entry) => scopedKeys.has(`${entry.occurrenceId}:${entry.occurrenceYear}`))
        return { kind: 'schedule-classes-not-found', missing }
      }
      if (ensured.kind === 'failed') {
        return { kind: 'schedule-sync-failed', message: ensured.error.message }
      }
    }

    const writes: AdminEnrollmentOptionDecisionWrite[] = []
    for (const option of targets) {
      if (decision === 'reject') {
        writes.push({
          occurrenceId: option.occurrence.id,
          occurrenceYear: option.occurrence.year,
          decision,
          addClassIds: [],
          dropOccurrence: false,
        })
        continue
      }

      if (!option.enrolling) {
        // Accepting a drop: `applyDecision` resolves every class of the
        // occurrence inside the locked transaction, so a class added by a
        // catalog sync after planning is removed too.
        writes.push({
          occurrenceId: option.occurrence.id,
          occurrenceYear: option.occurrence.year,
          decision,
          addClassIds: [],
          dropOccurrence: true,
        })
        continue
      }

      // Accepting an enrollment: the classes of the occurrence are loaded
      // once, and the lowest id is chosen so the student sees the course unit
      // once in the schedule.
      const classIds = await deps.adminEnrollmentRequests.findClassIds(option.occurrence.id, option.occurrence.year)
      // Pending but not applicable: nothing changes, and this is not
      // `not-pending`, so the UI can tell the admin why.
      if (classIds.length === 0) return { kind: 'occurrence-has-no-classes' }

      const [targetClass] = classIds
      writes.push({
        occurrenceId: option.occurrence.id,
        occurrenceYear: option.occurrence.year,
        decision,
        // Always ask for the target class: `applyDecision` checks the
        // student's current enrollments inside the transaction, so a
        // schedule refresh between planning and applying cannot skip an
        // enrollment the accepted option promised.
        addClassIds: targetClass !== undefined ? [targetClass] : [],
        dropOccurrence: false,
      })
    }

    return deps.adminEnrollmentRequests.applyDecision({
      adminUserId,
      requestId,
      userId: request.userId,
      options: writes,
    })
  }
}

export function createAcceptAdminEnrollmentRequest(deps: DecideDeps) {
  const decide = createDecideAdminEnrollmentRequest(deps)
  return (adminUserId: string, requestId: string): Promise<AdminEnrollmentRequestDecisionResult> =>
    decide(adminUserId, requestId, 'accept')
}

export function createRejectAdminEnrollmentRequest(deps: DecideDeps) {
  const decide = createDecideAdminEnrollmentRequest(deps)
  return (adminUserId: string, requestId: string): Promise<AdminEnrollmentRequestDecisionResult> =>
    decide(adminUserId, requestId, 'reject')
}
