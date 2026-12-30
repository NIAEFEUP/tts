import type { ClassDescriptor, ClassInfo, CourseInfo, CreateRequestData, SlotInfo, Student } from '../@types'

const exchangeIsValid = (exchange: Array<CreateRequestData>) => {
  for (const request of exchange) {
    if (!request.classNameRequesterGoesFrom || !request.classNameRequesterGoesTo) return false
  }

  return true
}

const isDirectExchange = (exchanges: Array<CreateRequestData>) => {
  return exchanges.some((exchange) => exchange.other_student)
}

/**
 * A direct swap needs the other student to be in a different class. Missing
 * class metadata is kept visible until the class list finishes loading.
 */
export const filterExchangeableStudents = (students: Student[], issuerClassName: string | null) => {
  if (!issuerClassName) return []
  return students.filter((student) => student.classInfo?.name !== issuerClassName)
}

export type ExchangeSelectionResolution =
  | { kind: 'none' }
  | { kind: 'pending' }
  | { kind: 'invalid' }
  | { kind: 'valid'; student: Student }

/** Re-resolves a selected student against the current roster and issuer class. */
export const resolveExchangeSelection = (
  selected: Student | null,
  roster: Student[] | undefined,
  issuerClassName: string | null,
): ExchangeSelectionResolution => {
  if (!selected) return { kind: 'none' }
  if (!issuerClassName) return { kind: 'invalid' }

  const current = roster ? roster.find((student) => student.mecNumber === selected.mecNumber) : selected
  if (!current) return { kind: 'invalid' }
  if (!current.classInfo) return { kind: 'pending' }
  if (filterExchangeableStudents([current], issuerClassName).length === 0) return { kind: 'invalid' }
  return { kind: 'valid', student: current }
}

/** Whether the schedule already shows the destination class for this course. */
export const previewMatchesDestination = (
  schedule: Array<ClassDescriptor>,
  courseId: number,
  destination: ClassInfo,
): boolean => {
  const currentCourse = schedule.filter((item) => item.courseInfo.id === courseId)
  const currentSlots = currentCourse
    .flatMap((item) => item.classInfo.slots.map((slot) => `${item.classInfo.id}:${slot.id}`))
    .sort()
  const destinationSlots = destination.slots.map((slot) => `${destination.id}:${slot.id}`).sort()
  return (
    currentCourse.every((item) => item.classInfo.id === destination.id && item.classInfo.name === destination.name) &&
    JSON.stringify(currentSlots) === JSON.stringify(destinationSlots)
  )
}

/** Restores one course's entries in the schedule preview from the baseline. */
export const restoreCoursePreview = (
  schedule: Array<ClassDescriptor>,
  courseId: number,
  baseline: Array<ClassDescriptor>,
): Array<ClassDescriptor> => schedule.filter((item) => item.courseInfo.id !== courseId).concat(baseline)

/** Replaces one course's preview entries with a destination class. */
export const applyCoursePreview = (
  schedule: Array<ClassDescriptor>,
  courseInfo: CourseInfo,
  destinationClass: ClassInfo,
  slots: Array<SlotInfo>,
): Array<ClassDescriptor> => {
  const next = schedule.filter((item) => item.courseInfo.id !== courseInfo.id)
  for (const slot of slots) {
    next.push({
      courseInfo,
      classInfo: {
        id: destinationClass.id,
        name: destinationClass.name,
        slots: [slot],
        filteredTeachers: [],
      },
    })
  }
  return next
}

export enum DirectExchangePendingMotive {
  USER_DID_NOT_ACCEPT = 1,
  OTHERS_DID_NOT_ACCEPT = 2,
  ACCEPTED = 3,
}

export enum AdminRequestType {
  DIRECT_EXCHANGE = 'direct_exchange',
  URGENT_EXCHANGE = 'urgent_exchange',
  ENROLLMENT = 'enrollment',
}

const exchangeUtils = {
  exchangeIsValid,
  isDirectExchange,
}

export default exchangeUtils
