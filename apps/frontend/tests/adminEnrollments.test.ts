import { describe, expect, it } from 'bun:test'

import type { ClassDescriptor } from '../src/@types'
import { enrollmentPreviewClasses, isDecidableEnrollment } from '../src/utils/admin/enrollments'

type Options = Parameters<typeof enrollmentPreviewClasses>[0]

const course = { id: 10, occurrenceYear: 2026, classes: [{ id: 3 }, { id: 1 }, { id: 2 }] }
const option = (enrolling: boolean, value: unknown = course) => [{ enrolling, course: value }] as unknown as Options
const schedule = (id: number, occurrenceYear = 2026) =>
  [{ classInfo: { id: 9 }, courseInfo: { id, occurrenceYear } }] as unknown as Array<ClassDescriptor>

describe('admin enrollment requests', () => {
  it('only allows decisions when the list marks the request as decidable', () => {
    expect(isDecidableEnrollment({ status: 'PENDING', adminState: 'UNTREATED', canDecide: true })).toBe(true)
    expect(isDecidableEnrollment({ status: 'PENDING', adminState: 'AWAITING_INFORMATION', canDecide: true })).toBe(true)
    expect(isDecidableEnrollment({ status: 'PENDING', adminState: 'PARTIALLY_TREATED', canDecide: true })).toBe(true)
    expect(isDecidableEnrollment({ status: 'PENDING', adminState: 'UNTREATED', canDecide: false })).toBe(false)
    expect(isDecidableEnrollment({ status: 'PENDING', adminState: 'REJECTED', canDecide: true })).toBe(false)
    expect(isDecidableEnrollment({ status: 'ACCEPTED', adminState: 'TREATED', canDecide: false })).toBe(false)
    expect(isDecidableEnrollment({ status: 'REJECTED', adminState: 'TREATED', canDecide: false })).toBe(false)
    expect(isDecidableEnrollment({ status: 'PARTIALLY_ACCEPTED', adminState: 'TREATED', canDecide: false })).toBe(false)
    expect(isDecidableEnrollment({ status: 'CANCELLED', adminState: 'UNTREATED', canDecide: false })).toBe(false)
  })

  it('previews an enrollment in the class with the lowest id', () => {
    expect(enrollmentPreviewClasses(option(true), schedule(99))[0].classInfo.id).toBe(1)
  })

  it('keeps the current class when the student is already enrolled', () => {
    expect(enrollmentPreviewClasses(option(true), schedule(10))).toEqual([])
  })

  it('does not mistake the same occurrence id in another year for a current enrollment', () => {
    expect(enrollmentPreviewClasses(option(true), schedule(10, 2025))[0].classInfo.id).toBe(1)
  })

  it('previews a drop as a course unit without a class', () => {
    const [drop] = enrollmentPreviewClasses(option(false), schedule(10))
    expect(drop.classInfo).toBeNull()
    expect(drop.courseInfo.id).toBe(10)
  })

  it('skips options whose occurrence has no data or no classes', () => {
    expect(enrollmentPreviewClasses(option(true, null), null)).toEqual([])
    expect(enrollmentPreviewClasses(option(true, { id: 10, classes: [] }), null)).toEqual([])
  })
})
