import type { EnrollmentRepository, StudentEnrollment } from '@/domain/ports/enrollment.repository'
import type { EnsureEnrollments } from './ensure-enrollments'

export type ScheduleEntry = {
  classId: number
  className: string
  occurrence: StudentEnrollment['occurrence']
  slots: StudentEnrollment['class']['slots']
}

export function createGetSchedule(deps: {
  enrollments: EnrollmentRepository
  /** Runs before the read so a first visit or stale schedule is synced from Sigarra. */
  ensureEnrollments?: EnsureEnrollments
}) {
  return async function getSchedule(userId: string): Promise<ScheduleEntry[]> {
    await deps.ensureEnrollments?.(userId)
    const enrollments = await deps.enrollments.findByUserId(userId)

    return enrollments.map(({ occurrence, class: classRow }) => ({
      classId: classRow.id,
      className: classRow.name,
      occurrence,
      slots: [...classRow.slots].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute),
    }))
  }
}
