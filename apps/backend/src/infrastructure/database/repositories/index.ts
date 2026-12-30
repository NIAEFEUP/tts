import type { Db } from '@/infrastructure/database/prisma'
import type { CourseRepository } from '@/domain/ports/course.repository'
import type { CourseUnitRepository } from '@/domain/ports/course-unit.repository'
import type { FacultyRepository } from '@/domain/ports/faculty.repository'
import type { OccurrenceRepository } from '@/domain/ports/occurrence.repository'
import type { UserRepository } from '@/domain/ports/user.repository'
import type { SessionRepository } from '@/domain/ports/session.repository'
import type { EnrollmentRepository } from '@/domain/ports/enrollment.repository'
import type { EligibleOccurrenceRepository } from '@/domain/ports/eligible-occurrence.repository'
import type { StudentCourseMetadataRepository } from '@/domain/ports/student-course-metadata.repository'
import type { ClassRepository } from '@/domain/ports/class.repository'
import type { SlotRepository } from '@/domain/ports/slot.repository'
import type { ExchangeRepository } from '@/domain/ports/exchange.repository'
import type { ExchangePeriodsRepository } from '@/domain/ports/exchange-period.repository'
import type { AdminRepository } from '@/domain/ports/admin.repository'
import type { AdminUserRepository } from '@/domain/ports/admin-user.repository'
import type { EnrollmentRequestRepository } from '@/domain/ports/enrollment-request.repository'
import type { AdminEnrollmentRequestRepository } from '@/domain/ports/admin-enrollment-request.repository'
import type { AdminExchangeRepository } from '@/domain/ports/admin-exchange.repository'
import type { SettingsRepository } from '@/domain/ports/settings.repository'
import type { PlannerStateRepository } from '@/domain/ports/planner-state.repository'

import { createExchangePeriodsRepository } from './prisma-exchange-periods.repository'
import { createCourseRepository } from './prisma-course.repository'
import { createCourseUnitRepository } from './prisma-course-unit.repository'
import { createFacultyRepository } from './prisma-faculty.repository'
import { createOccurrenceRepository } from './prisma-occurrence.repository'
import { createUserRepository } from './user.repository'
import { createSessionRepository } from './session.repository'
import { createEnrollmentRepository } from './prisma-enrollment.repository'
import { createEligibleOccurrenceRepository } from './prisma-eligible-occurrence.repository'
import { createStudentCourseMetadataRepository } from './prisma-student-course-metadata.repository'
import { createClassRepository } from './prisma-class.repository'
import { createSlotRepository } from './prisma-slot.repository'
import { createExchangeRepository } from './prisma-exchange.repository'
import { createAdminRepository } from './prisma-admin.repository'
import { createPrismaAdminUserRepository } from './prisma-admin-user.repository'
import { createEnrollmentRequestRepository } from './prisma-enrollment-request.repository'
import { createPrismaAdminEnrollmentRequestRepository } from './prisma-admin-enrollment-request.repository'
import { createPrismaAdminExchangeRepository } from './prisma-admin-exchange.repository'
import { createSettingsRepository } from './prisma-settings.repository'
import { createPlannerStateRepository } from './prisma-planner-state.repository'

export type Repositories = {
  courseRepository: CourseRepository
  courseUnitRepository: CourseUnitRepository
  facultyRepository: FacultyRepository
  occurrenceRepository: OccurrenceRepository
  userRepository: UserRepository
  sessionRepository: SessionRepository
  enrollmentRepository: EnrollmentRepository
  eligibleOccurrenceRepository: EligibleOccurrenceRepository
  studentCourseMetadataRepository: StudentCourseMetadataRepository
  classRepository: ClassRepository
  slotRepository: SlotRepository
  exchangeRepository: ExchangeRepository
  exchangePeriodsRepository: ExchangePeriodsRepository
  adminRepository: AdminRepository
  adminUserRepository: AdminUserRepository
  enrollmentRequestRepository: EnrollmentRequestRepository
  adminEnrollmentRequestRepository: AdminEnrollmentRequestRepository
  settingsRepository: SettingsRepository
  adminExchangeRepository: AdminExchangeRepository
  plannerStateRepository: PlannerStateRepository
}

export type RepositoryOptions = {
  /** Days an admin decision that Sigarra has not shown yet is kept over its answer. */
  adminDecisionKeepDays?: number
}

export function createRepositories(db: Db, { adminDecisionKeepDays }: RepositoryOptions = {}): Repositories {
  return {
    courseRepository: createCourseRepository({ db }),
    courseUnitRepository: createCourseUnitRepository({ db }),
    facultyRepository: createFacultyRepository({ db }),
    occurrenceRepository: createOccurrenceRepository({ db }),
    userRepository: createUserRepository({ db }),
    sessionRepository: createSessionRepository({ db }),
    enrollmentRepository: createEnrollmentRepository({ db, adminDecisionKeepDays }),
    eligibleOccurrenceRepository: createEligibleOccurrenceRepository({ db }),
    studentCourseMetadataRepository: createStudentCourseMetadataRepository({ db }),
    classRepository: createClassRepository({ db }),
    slotRepository: createSlotRepository({ db }),
    exchangeRepository: createExchangeRepository({ db }),
    exchangePeriodsRepository: createExchangePeriodsRepository({ db }),
    adminRepository: createAdminRepository({ db }),
    adminUserRepository: createPrismaAdminUserRepository({ db }),
    enrollmentRequestRepository: createEnrollmentRequestRepository({ db }),
    adminEnrollmentRequestRepository: createPrismaAdminEnrollmentRequestRepository({ db }),
    adminExchangeRepository: createPrismaAdminExchangeRepository({ db }),
    settingsRepository: createSettingsRepository({ db }),
    plannerStateRepository: createPlannerStateRepository({ db }),
  }
}
