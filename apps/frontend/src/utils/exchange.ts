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
  | { kind: 'pending'; student: Student }
  | { kind: 'awaiting-class'; student: Student }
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
  if (!current.classInfo) {
    return selected.classInfo ? { kind: 'pending', student: current } : { kind: 'awaiting-class', student: current }
  }
  if (filterExchangeableStudents([current], issuerClassName).length === 0) return { kind: 'invalid' }
  return { kind: 'valid', student: current }
}

/** Updates a restored draft to the current starting class, dropping an invalid destination. */
export const restorePriorExchangeDraft = (
  request: CreateRequestData | undefined,
  issuerClass: ClassInfo | null,
  issuerClassName: string | null,
  roster?: Student[],
): CreateRequestData | undefined => {
  if (!request) return undefined

  let candidate = request
  if (request.other_student) {
    const resolution = resolveExchangeSelection(request.other_student, roster, issuerClassName)
    if (resolution.kind === 'invalid') return undefined
    if (resolution.kind === 'awaiting-class') {
      candidate = {
        ...request,
        other_student: resolution.student,
        toClassId: undefined,
        classNameRequesterGoesTo: '',
      }
    } else if (resolution.kind === 'valid' && resolution.student.classInfo) {
      candidate = {
        ...request,
        other_student: resolution.student,
        toClassId: resolution.student.classInfo.id,
        classNameRequesterGoesTo: resolution.student.classInfo.name,
      }
    }
  }

  const updated: CreateRequestData = {
    ...candidate,
    fromClassId: issuerClass?.id ?? candidate.fromClassId,
    classNameRequesterGoesFrom: issuerClassName ?? candidate.classNameRequesterGoesFrom,
  }
  const destinationIsIssuer =
    (issuerClassName !== null && updated.classNameRequesterGoesTo === issuerClassName) ||
    (issuerClass?.id !== undefined && updated.toClassId === issuerClass.id)
  return destinationIsIssuer ? undefined : updated
}

/** Whether two drafts carry the same exchange fields worth persisting. */
export const exchangeDraftsEqual = (first: CreateRequestData, second: CreateRequestData): boolean =>
  first.occurrenceId === second.occurrenceId &&
  first.occurrenceYear === second.occurrenceYear &&
  first.fromClassId === second.fromClassId &&
  first.toClassId === second.toClassId &&
  first.classNameRequesterGoesFrom === second.classNameRequesterGoesFrom &&
  first.classNameRequesterGoesTo === second.classNameRequesterGoesTo &&
  first.other_student?.mecNumber === second.other_student?.mecNumber &&
  first.other_student?.classInfo?.id === second.other_student?.classInfo?.id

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
