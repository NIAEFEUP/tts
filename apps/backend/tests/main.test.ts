import { describe, expect, it } from 'bun:test'

import type { ScheduleSync } from '@/domain/ports/schedule-sync'
import type { StudentCourseMetadataSource } from '@/domain/ports/student-course-metadata.source'
import type { ActiveTerm } from '@/domain/value-objects/active-term'
import { createScheduleSync, createStudentCourseMetadataSync } from '@/main'

const fakeSync = (): ScheduleSync => ({ fetchEnrollments: async () => [] })
const activeTerm = async (): Promise<ActiveTerm> => ({ year: 2025, semester: 1 })

describe('main composition factories', () => {
  describe('createScheduleSync', () => {
    it('prefers an explicitly injected sync', () => {
      const injected = fakeSync()
      const selected = createScheduleSync(
        { username: '202207150', password: 'secret' },
        activeTerm,
        injected,
        fakeSync,
        fakeSync,
      )

      expect(selected).toBe(injected)
    })

    it('uses the real sync when both credentials are set', () => {
      const real = fakeSync()
      const selected = createScheduleSync(
        { username: '202207150', password: 'secret' },
        activeTerm,
        undefined,
        () => real,
        fakeSync,
      )

      expect(selected).toBe(real)
    })

    it('uses the unconfigured sync when either credential is missing', () => {
      const stub = fakeSync()
      const missing = [
        { username: '', password: 'secret' },
        { username: '202207150', password: '' },
        { username: '', password: '' },
      ]

      for (const credentials of missing) {
        const selected = createScheduleSync(credentials, activeTerm, undefined, fakeSync, () => stub)

        expect(selected).toBe(stub)
      }
    })
  })

  const fakeCourseMetadataSync = (): StudentCourseMetadataSource => ({
    fetchCourses: async () => ({ kind: 'ok', courses: [] }),
  })

  describe('createStudentCourseMetadataSync', () => {
    it('prefers an explicitly injected source', () => {
      const injected = fakeCourseMetadataSync()
      const selected = createStudentCourseMetadataSync(
        { username: '202207150', password: 'secret' },
        injected,
        fakeCourseMetadataSync,
      )

      expect(selected).toBe(injected)
    })

    it('uses the real source when both credentials are set', () => {
      const real = fakeCourseMetadataSync()
      const selected = createStudentCourseMetadataSync(
        { username: '202207150', password: 'secret' },
        undefined,
        () => real,
      )

      expect(selected).toBe(real)
    })

    it('leaves the cache untouched when either credential is missing', () => {
      const missing = [
        { username: '', password: 'secret' },
        { username: '202207150', password: '' },
        { username: '', password: '' },
      ]

      for (const credentials of missing) {
        expect(createStudentCourseMetadataSync(credentials, undefined, fakeCourseMetadataSync)).toBeUndefined()
      }
    })
  })
})
