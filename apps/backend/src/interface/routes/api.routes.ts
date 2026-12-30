import { Elysia } from 'elysia'

import { healthRoutes } from './health.routes'
import { configRoutes } from './config.routes'
import { scheduleRoutes } from './users/schedule.routes'
import { scheduleRefreshRoutes } from './users/schedule-refresh.routes'
import { plannerStateRoutes } from './users/planner-state.routes'
import { facultyRoutes } from './faculties.routes'
import { courseRoutes } from './courses.routes'
import { courseUnitRoutes } from './course-units.routes'
import { occurrenceRoutes } from './occurrences.routes'
import { authRoutes } from './auth/auth.routes'
import type { AuthRoutesDeps } from './auth/auth.routes'
import { authCompatRoutes } from './auth/auth-compat.routes'
import { enrollmentRoutes } from './users/enrollments.routes'
import { eligibleOccurrencesRoutes } from './users/eligible-occurrences.routes'
import { enrollmentRequestRoutes } from './enrollment-requests/enrollment-requests.routes'
import { studentRoutes } from './students/students.routes'
import { meRoutes } from './users/me.routes'
import { classRoutes } from './class.routes'
import { slotRoutes } from './slots.routes'
import { myExchangesRoutes } from './users/exchanges.routes'
import { exchangeVerificationRoutes } from './exchange-verification.routes'
import { exchangesRoutes } from './exchanges.routes'
import { adminChangesRoutes } from './admin/admin-changes.routes'
import { adminScopeRoutes } from './admin/admin.routes'
import { adminEnrollmentRequestRoutes } from './admin/admin-enrollment-requests.routes'
import { adminConfigRoutes } from './admin/admin-config.routes'
import { adminExchangesRoutes } from './admin/admin-exchanges.routes'
import { adminUsersRoutes } from './admin/admin-users.routes'
import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { StudentPhotoSource } from '@/domain/ports/student-photo.source'
import type { EnsureOccurrenceClasses } from '@/application/use-cases/catalog/ensure-occurrence-classes'
import type { EnsureEnrollments } from '@/application/use-cases/schedule/ensure-enrollments'
import type { SyncStudentCourseMetadata } from '@/application/use-cases/students/sync-student-course-metadata'
import type { CheckTermSchedules } from '@/application/use-cases/config/check-term-schedules'

export const createApiRoutes = (
  deps: AuthRoutesDeps & {
    scheduleSync: ScheduleSync
    /** First-visit sync only, for admin decisions. */
    ensureEnrollments: EnsureEnrollments
    /** First-visit sync plus TTL refresh, for the student's own reads. */
    ensureFreshEnrollments: EnsureEnrollments
    classesRefresh?: EnsureOccurrenceClasses
    classesRefreshWaitMs?: number
    studentPhotos: StudentPhotoSource
    refreshStudentCourseMetadata?: SyncStudentCourseMetadata
    checkTermSchedules?: CheckTermSchedules
  },
) => {
  return new Elysia()
    .use(healthRoutes)
    .use(configRoutes)
    .use(facultyRoutes({ sessions: deps.sessions }))
    .use(courseRoutes({ sessions: deps.sessions }))
    .use(courseUnitRoutes({ sessions: deps.sessions }))
    .use(
      occurrenceRoutes({
        sessions: deps.sessions,
        classesRefresh: deps.classesRefresh,
        classesRefreshWaitMs: deps.classesRefreshWaitMs,
      }),
    )
    .use(authRoutes(deps))
    .use(authCompatRoutes(deps))
    .use(meRoutes({ sessions: deps.sessions }))
    .use(enrollmentRoutes(deps.sessions))
    .use(eligibleOccurrencesRoutes(deps.sessions, deps.ensureFreshEnrollments))
    .use(enrollmentRequestRoutes({ sessions: deps.sessions }))
    .use(scheduleRoutes({ sessions: deps.sessions, ensureEnrollments: deps.ensureFreshEnrollments }))
    .use(
      scheduleRefreshRoutes({
        sessions: deps.sessions,
        sync: deps.scheduleSync,
        refreshStudentCourseMetadata: deps.refreshStudentCourseMetadata,
      }),
    )
    .use(plannerStateRoutes({ sessions: deps.sessions }))
    .use(studentRoutes({ sessions: deps.sessions, photos: deps.studentPhotos }))
    .use(classRoutes({ sessions: deps.sessions }))
    .use(slotRoutes({ sessions: deps.sessions }))
    .use(myExchangesRoutes(deps.sessions))
    .use(exchangesRoutes({ sessions: deps.sessions, sync: deps.scheduleSync }))
    .use(exchangeVerificationRoutes({ sync: deps.scheduleSync }))
    .use(adminScopeRoutes({ sessions: deps.sessions }))
    .use(adminExchangesRoutes({ sessions: deps.sessions, sync: deps.scheduleSync }))
    .use(adminEnrollmentRequestRoutes({ sessions: deps.sessions, ensureEnrollments: deps.ensureEnrollments }))
    .use(adminConfigRoutes({ sessions: deps.sessions, checkTermSchedules: deps.checkTermSchedules }))
    .use(adminUsersRoutes({ sessions: deps.sessions }))
    .use(adminChangesRoutes({ sessions: deps.sessions }))
}
