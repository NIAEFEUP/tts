import { describe, expect, it } from 'bun:test'

import type { ClassDescriptor, ClassInfo, CourseInfo, CreateRequestData, SlotInfo, Student } from '../src/@types'
import {
  exchangeDraftsEqual,
  filterExchangeableStudents,
  previewMatchesDestination,
  resolveExchangeSelection,
  restoreCoursePreview,
  restorePriorExchangeDraft,
} from '../src/utils/exchange'

const classInfo = (id: number, name: string, slotIds: number[] = []): ClassInfo => ({
  id,
  name,
  filteredTeachers: [],
  slots: slotIds.map((slotId) => ({ id: slotId }) as SlotInfo),
})

const student = (mecNumber: number, className?: string): Student => ({
  userId: `up2020${String(mecNumber).padStart(5, '0')}`,
  name: `Student ${mecNumber}`,
  mecNumber,
  classInfo: className ? classInfo(mecNumber, className) : undefined,
})

const course = (id: number): CourseInfo => ({
  id,
  occurrenceYear: 2026,
  course: 1,
  course_unit_year: 1,
  course_unit_id: id,
  ects: 6,
  acronym: 'LES',
  name: 'LES',
  url: '',
  hash: '',
})

describe('filterExchangeableStudents', () => {
  it('regression #1169: hides students in the issuer class and keeps other classes', () => {
    const students = [student(1, '1MESW02'), student(2, '1MESW01'), student(3)]

    expect(filterExchangeableStudents(students, '1MESW02').map((row) => row.mecNumber)).toEqual([2, 3])
  })

  it('keeps students visible while their class metadata is still loading', () => {
    const students = [student(1, '1MESW02'), student(2)]

    expect(filterExchangeableStudents(students, '1MESW02').map((row) => row.mecNumber)).toEqual([2])
  })

  it('hides every student while the issuer class is unknown', () => {
    const students = [student(1, '1MESW02'), student(2, '1MESW01')]

    expect(filterExchangeableStudents(students, null)).toEqual([])
  })
})

describe('resolveExchangeSelection', () => {
  it('invalidates a selected student moved into the issuer class', () => {
    const selected = student(2, '1MESW01')
    const roster = [student(2, '1MESW02')]

    expect(resolveExchangeSelection(selected, roster, '1MESW02')).toEqual({ kind: 'invalid' })
  })

  it('waits while the selected student roster class metadata is loading', () => {
    const selected = student(2, '1MESW01')
    const roster = [student(2)]

    expect(resolveExchangeSelection(selected, roster, '1MESW02')).toEqual({
      kind: 'pending',
      student: roster[0],
    })
  })

  it('marks a newly picked student without class metadata as awaiting its class', () => {
    const selected = student(2)
    const roster = [student(2)]

    expect(resolveExchangeSelection(selected, roster, '1MESW02')).toEqual({
      kind: 'awaiting-class',
      student: roster[0],
    })
  })

  it('invalidates when the issuer class is unresolved even if the student class is missing', () => {
    expect(resolveExchangeSelection(student(2), [student(2)], null)).toEqual({ kind: 'invalid' })
  })

  it('returns the refreshed eligible student', () => {
    const selected = student(2, '1MESW01')
    const roster = [student(2, '1MESW02')]

    expect(resolveExchangeSelection(selected, roster, '1MESW01')).toEqual({
      kind: 'valid',
      student: roster[0],
    })
  })
})

describe('preview helpers', () => {
  const courseInfo = course(587177)
  const original = classInfo(101, '1MESW01', [1, 2])
  const destination = classInfo(102, '1MESW02', [1, 2])
  const descriptor = (info: ClassInfo): ClassDescriptor => ({ courseInfo, classInfo: info })
  const previewOf = (info: ClassInfo): ClassDescriptor[] =>
    info.slots.map((slot) => descriptor({ ...info, slots: [slot] }))

  it('detects when the schedule still shows the original class instead of the destination', () => {
    expect(previewMatchesDestination(previewOf(original), courseInfo.id, destination)).toBe(false)
    expect(previewMatchesDestination(previewOf(destination), courseInfo.id, destination)).toBe(true)
  })

  it('restores the baseline and removes a stale preview even when the baseline is empty', () => {
    expect(
      restoreCoursePreview([descriptor(destination)], courseInfo.id, [descriptor(original)]).map(
        (item) => item.classInfo.id,
      ),
    ).toEqual([original.id])
    expect(restoreCoursePreview([descriptor(destination)], courseInfo.id, [])).toEqual([])
  })
})

describe('restorePriorExchangeDraft', () => {
  const destination = classInfo(102, '1MESW02')
  const draft: CreateRequestData = {
    occurrenceId: 587177,
    occurrenceYear: 2026,
    courseUnitName: 'LES',
    courseUnitAcronym: 'LES',
    fromClassId: 101,
    toClassId: 102,
    classNameRequesterGoesFrom: '1MESW01',
    classNameRequesterGoesTo: '1MESW02',
  }

  it('updates a restored draft to the current starting class', () => {
    const newerIssuer = classInfo(103, '1MESW03')

    expect(restorePriorExchangeDraft(draft, newerIssuer, newerIssuer.name)).toEqual({
      ...draft,
      fromClassId: 103,
      classNameRequesterGoesFrom: '1MESW03',
    })
  })

  it('drops a restored draft whose destination is now the starting class', () => {
    expect(restorePriorExchangeDraft(draft, destination, destination.name)).toBeUndefined()
  })

  it('keeps the saved starting class id when the starting class cannot be found', () => {
    expect(restorePriorExchangeDraft(draft, null, null)).toEqual(draft)
  })

  it('keeps an incomplete direct draft when the saved student still lacks class metadata', () => {
    const pendingStudent = student(7)
    const directDraft: CreateRequestData = {
      ...draft,
      other_student: pendingStudent,
    }
    const issuer = classInfo(101, '1MESW01')

    expect(restorePriorExchangeDraft(directDraft, issuer, issuer.name, [student(7)])).toEqual({
      ...directDraft,
      other_student: student(7),
      toClassId: undefined,
      classNameRequesterGoesTo: '',
    })
  })

  it('does not restore a direct draft whose saved student moved into the starting class', () => {
    const directDraft: CreateRequestData = {
      ...draft,
      other_student: student(7, '1MESW02'),
    }
    const issuer = classInfo(101, '1MESW01')

    expect(restorePriorExchangeDraft(directDraft, issuer, issuer.name, [student(7, '1MESW01')])).toBeUndefined()
  })

  it('restores a direct draft with its refreshed eligible student destination', () => {
    const directDraft: CreateRequestData = {
      ...draft,
      other_student: student(7, '1MESW02'),
    }
    const issuer = classInfo(101, '1MESW01')
    const refreshed = student(7, '1MESW03')
    const restored = restorePriorExchangeDraft(directDraft, issuer, issuer.name, [refreshed])

    expect(restored).toEqual({
      ...draft,
      other_student: refreshed,
      toClassId: refreshed.classInfo?.id,
      classNameRequesterGoesTo: '1MESW03',
    })
    expect(exchangeDraftsEqual(directDraft, restored!)).toBe(false)
  })
})
