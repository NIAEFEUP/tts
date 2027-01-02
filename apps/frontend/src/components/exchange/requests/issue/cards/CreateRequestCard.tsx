import { ArrowRight, Trash, ChevronDown } from 'lucide-react'
import { Dispatch, SetStateAction, useContext, useEffect, useRef, useState } from 'react'
import { ClassDescriptor, CourseInfo, SlotInfo, ClassInfo, CreateRequestData, Student } from '../../../../../@types'
import { ScrollArea } from '../../../../ui/scroll-area'
import ScheduleContext from '../../../../../contexts/ScheduleContext'
import useRequestCardCourseMetadata from '../../../../../hooks/useRequestCardCourseMetadata'
import { Button } from '../../../../ui/new/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../../../ui/card'
import { Menu } from '../../../../ui/new/menu'
import { Popover } from '../../../../ui/new/popover'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '../../../../ui/command'
import {
  applyCoursePreview,
  exchangeDraftsEqual,
  filterExchangeableStudents,
  previewMatchesDestination,
  resolveExchangeSelection,
  restoreCoursePreview,
  restorePriorExchangeDraft,
} from '../../../../../utils/exchange'

type Props = {
  courseInfo: CourseInfo
  hasStudentToExchange: boolean
  setSelectedCourseUnits: Dispatch<SetStateAction<CourseInfo[]>>
  requestsHook: [Map<number, CreateRequestData>, Dispatch<SetStateAction<Map<number, CreateRequestData>>>]
}

export const CreateRequestCard = ({
  courseInfo,
  hasStudentToExchange,
  setSelectedCourseUnits,
  requestsHook,
}: Props) => {
  const { data: requestMetadata } = useRequestCardCourseMetadata(courseInfo?.id, courseInfo?.occurrenceYear, {
    includeStudents: hasStudentToExchange,
  })
  const [requests, setRequests] = requestsHook
  const [issuerOriginClass, setIssuerOriginClass] = useState<ClassInfo | null>(null)
  const [issuerOriginClassName, setIssuerOriginClassName] = useState<string | null>(null)
  const [selectedDestinationClass, setSelectedDestinationClass] = useState<ClassInfo | null>(null)
  const [selectedDestinationStudent, setSelectedDestinationStudent] = useState<Student | null>(null)
  const [studentDropdownOpen, setStudentDropdownOpen] = useState<boolean>(false)
  const { exchangeSchedule, originalExchangeSchedule, setExchangeSchedule } = useContext(ScheduleContext)
  const [beforePreviewClass, setBeforePreviewClass] = useState<Array<ClassDescriptor> | null>(null)
  const appliedSelectionRef = useRef<string | null>(null)
  const appliedStudentMecRef = useRef<number | null>(null)
  const previewBaselineRef = useRef<string | null>(null)
  const requestBeforeStudentRef = useRef<{ request: CreateRequestData | undefined } | null>(null)
  const originalCourseSchedule = originalExchangeSchedule.filter((item) => item.courseInfo.id === courseInfo.id)
  const originalCourseKey = JSON.stringify(originalCourseSchedule)

  const restoreBaseline = () =>
    previewBaselineRef.current === originalCourseKey && beforePreviewClass ? beforePreviewClass : originalCourseSchedule

  const restoreBeforePreviewClass = () => {
    if (!beforePreviewClass) return

    const baseline = restoreBaseline()
    setExchangeSchedule((prevExchangeSchedule) => restoreCoursePreview(prevExchangeSchedule, courseInfo.id, baseline))

    setSelectedDestinationClass(null)
    setBeforePreviewClass(null)
    previewBaselineRef.current = null
  }

  const restoreSavedDraft = (
    previousRequest: CreateRequestData | undefined,
    options: { keepStudent?: boolean } = {},
  ) => {
    const candidate =
      previousRequest && options.keepStudent === false && previousRequest.other_student
        ? { ...previousRequest, other_student: undefined }
        : previousRequest
    const originClassName = findIssuerOriginClassName()
    const originClass = findClassInfoByName(originClassName)
    const restored = restorePriorExchangeDraft(candidate, originClass, originClassName, requestMetadata?.students)
    const baseline = restoreBaseline()
    setRequests((prev) => {
      const updated = new Map(prev)
      if (restored) updated.set(courseInfo.id, restored)
      else updated.delete(courseInfo.id)
      return updated
    })

    const restoredClass = restored ? findClassInfoByName(restored.classNameRequesterGoesTo) : null
    setExchangeSchedule((prev) => {
      const restoredSchedule = restoreCoursePreview(prev, courseInfo.id, baseline)
      return restoredClass
        ? applyCoursePreview(restoredSchedule, courseInfo, restoredClass, restoredClass.slots)
        : restoredSchedule
    })
    setBeforePreviewClass(restoredClass ? baseline : null)
    previewBaselineRef.current = restoredClass ? originalCourseKey : null
    setSelectedDestinationClass(restoredClass)
    setSelectedDestinationStudent(null)
  }

  useEffect(() => {
    if (!hasStudentToExchange) {
      appliedSelectionRef.current = null
      appliedStudentMecRef.current = null
      const awaitingClass = selectedDestinationStudent !== null && !selectedDestinationStudent.classInfo
      const previous = requestBeforeStudentRef.current
      requestBeforeStudentRef.current = null
      if (awaitingClass) restoreSavedDraft(previous?.request, { keepStudent: false })
      setSelectedDestinationStudent(null)
      return
    }

    const resolution = resolveExchangeSelection(
      selectedDestinationStudent,
      requestMetadata?.students,
      issuerOriginClassName,
    )
    if (resolution.kind === 'none') {
      appliedSelectionRef.current = null
      appliedStudentMecRef.current = null
      requestBeforeStudentRef.current = null
      return
    }
    if (resolution.kind === 'pending') {
      if (appliedStudentMecRef.current !== resolution.student.mecNumber) {
        appliedSelectionRef.current = null
        appliedStudentMecRef.current = resolution.student.mecNumber
      }
      return
    }

    if (resolution.kind === 'awaiting-class') {
      appliedSelectionRef.current = null
      appliedStudentMecRef.current = resolution.student.mecNumber
      const current = requests.get(courseInfo.id)
      const hasCompleteDraft =
        current !== undefined && current.classNameRequesterGoesTo !== '' && current.toClassId !== undefined
      const wrongStudent = current?.other_student?.mecNumber !== resolution.student.mecNumber
      if (current === undefined || hasCompleteDraft || wrongStudent) {
        const originClassName = findIssuerOriginClassName()
        const originClass = findClassInfoByName(originClassName)
        const placeholder: CreateRequestData = {
          occurrenceId: courseInfo.id,
          occurrenceYear: courseInfo.occurrenceYear,
          courseUnitName: courseInfo.name,
          courseUnitAcronym: courseInfo.acronym,
          fromClassId: originClass?.id,
          toClassId: undefined,
          classNameRequesterGoesFrom: originClassName ?? '',
          classNameRequesterGoesTo: '',
          other_student: resolution.student,
        }
        setRequests((prev) => {
          const updated = new Map(prev)
          updated.set(courseInfo.id, placeholder)
          return updated
        })
        restoreBeforePreviewClass()
        setSelectedDestinationClass(null)
      }
      return
    }

    if (resolution.kind === 'invalid') {
      appliedSelectionRef.current = null
      appliedStudentMecRef.current = null
      const previous = requestBeforeStudentRef.current
      requestBeforeStudentRef.current = null
      const issuerUnresolved = !issuerOriginClassName
      restoreSavedDraft(issuerUnresolved ? undefined : previous?.request)
      return
    }

    const currentStudent = resolution.student
    const selectionKey = JSON.stringify([
      currentStudent.mecNumber,
      currentStudent.name,
      currentStudent.classInfo?.id ?? null,
      currentStudent.classInfo?.name ?? null,
      currentStudent.classInfo?.slots ?? null,
      issuerOriginClassName,
    ])
    if (appliedSelectionRef.current === selectionKey) return
    appliedSelectionRef.current = selectionKey
    appliedStudentMecRef.current = currentStudent.mecNumber

    if (currentStudent !== selectedDestinationStudent) setSelectedDestinationStudent(currentStudent)
    if (currentStudent.classInfo) {
      togglePreview(currentStudent.classInfo, currentStudent.classInfo.slots)
      setSelectedDestinationClass(currentStudent.classInfo)
      addRequest(currentStudent.classInfo, currentStudent)
    } else {
      restoreBeforePreviewClass()
    }
  }, [selectedDestinationStudent, hasStudentToExchange, issuerOriginClassName, requestMetadata])

  // A schedule reset (for example after automatic revalidation) can restore
  // the course's original class while a student selection is still active.
  // Keep the visible preview aligned with the selected destination even when
  // the selection key itself did not change.
  useEffect(() => {
    if (!hasStudentToExchange) return

    const resolution = resolveExchangeSelection(
      selectedDestinationStudent,
      requestMetadata?.students,
      issuerOriginClassName,
    )
    if (resolution.kind !== 'valid') return

    const destination = resolution.student.classInfo
    if (!destination) return
    if (previewMatchesDestination(exchangeSchedule, courseInfo.id, destination)) return

    togglePreview(destination, destination.slots)
  }, [
    exchangeSchedule,
    hasStudentToExchange,
    selectedDestinationStudent,
    courseInfo,
    originalExchangeSchedule,
    requestMetadata,
    issuerOriginClassName,
  ])

  useEffect(() => {
    if (!originalExchangeSchedule || !courseInfo) return
    const originClassName = findIssuerOriginClassName()
    const originClass = findClassInfoByName(originClassName)

    setIssuerOriginClassName(originClassName)
    setIssuerOriginClass(originClass)

    const request = requests.get(courseInfo.id)
    if (request && !selectedDestinationStudent) {
      const restored = restorePriorExchangeDraft(request, originClass, originClassName, requestMetadata?.students)
      const changed = !restored || !exchangeDraftsEqual(request, restored)
      if (changed) {
        setRequests((prev) => {
          const updated = new Map(prev)
          if (restored) updated.set(courseInfo.id, restored)
          else updated.delete(courseInfo.id)
          return updated
        })
      }
      const destinationClass = restored ? findClassInfoByName(restored.classNameRequesterGoesTo) : null
      setSelectedDestinationClass(destinationClass)
      const destinationChanged =
        !restored ||
        restored.toClassId !== request.toClassId ||
        restored.classNameRequesterGoesTo !== request.classNameRequesterGoesTo
      if (restored && destinationChanged && destinationClass) {
        togglePreview(destinationClass, destinationClass.slots)
      } else if (!restored && destinationChanged) {
        restoreBeforePreviewClass()
      }
    }
  }, [originalExchangeSchedule, courseInfo, requestMetadata])

  const findIssuerOriginClassName = (): string | null => {
    const scheduleItem = originalExchangeSchedule
      .filter((item) => item.classInfo?.slots?.[0]?.lesson_type !== 'T')
      .find((item: ClassDescriptor) => item.courseInfo.id === courseInfo.id)

    return scheduleItem?.classInfo.name || null
  }

  const findClassInfoByName = (className: string | null): ClassInfo | null => {
    return requestMetadata?.classes?.find((classInfo: ClassInfo) => classInfo.name === className) || null
  }

  const excludeClass = () => {
    setRequests((previous) => {
      if (!previous.has(courseInfo.id)) return previous
      const updated = new Map(previous)
      updated.delete(courseInfo.id)
      return updated
    })

    const newExchangeSchedule = exchangeSchedule.filter((scheduleItem) => scheduleItem.courseInfo.id !== courseInfo.id)
    newExchangeSchedule.push(
      ...originalExchangeSchedule.filter((scheduleItem) => scheduleItem.courseInfo.id === courseInfo.id),
    )
    setExchangeSchedule(newExchangeSchedule)

    setSelectedCourseUnits((prev) => prev.filter((currentCourseInfo) => currentCourseInfo.id !== courseInfo.id))
  }

  const addRequest = (destinationClass: ClassInfo, student: Student | null = selectedDestinationStudent) => {
    const currentRequest: CreateRequestData = {
      occurrenceId: courseInfo.id,
      occurrenceYear: courseInfo.occurrenceYear,
      courseUnitName: courseInfo.name,
      courseUnitAcronym: courseInfo.acronym,
      fromClassId: issuerOriginClass?.id,
      toClassId: destinationClass.id,
      classNameRequesterGoesFrom: issuerOriginClassName,
      classNameRequesterGoesTo: destinationClass.name,
      other_student: student,
    }

    setRequests((previous) => {
      const updated = new Map(previous)
      updated.set(courseInfo.id, currentRequest)
      return updated
    })
  }

  const exchangeableStudents = filterExchangeableStudents(requestMetadata?.students ?? [], issuerOriginClassName)

  const togglePreview = (destinationClass: ClassInfo, slots: SlotInfo[]) => {
    if (!beforePreviewClass || previewBaselineRef.current !== originalCourseKey) {
      previewBaselineRef.current = originalCourseKey
      setBeforePreviewClass(originalCourseSchedule)
    }
    setExchangeSchedule((previousSchedule) => applyCoursePreview(previousSchedule, courseInfo, destinationClass, slots))
  }

  return (
    <Card key={courseInfo.name} className="shadow-md">
      <CardHeader className="flex flex-row justify-between items-center gap-4">
        <CardTitle className="text-md">{courseInfo.name}</CardTitle>
        <div className="flex flex-row items-center gap-x-2">
          <Button variant="destructive" size="md" square className="p-2 h-8 w-8" onClick={() => excludeClass()}>
            <Trash size="18" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-y-4">
        {(!hasStudentToExchange || (selectedDestinationStudent && hasStudentToExchange)) && (
          <div className="flex flex-row items-center gap-x-2">
            <p>{issuerOriginClassName}</p>
            <ArrowRight size="18" />
            <div className="p-2 rounded-md w-full">
              {hasStudentToExchange && selectedDestinationStudent && selectedDestinationStudent.classInfo ? (
                <p>{selectedDestinationStudent.classInfo.name}</p>
              ) : hasStudentToExchange && selectedDestinationStudent ? (
                <Button variant="outline" size="md" className="w-full justify-between" disabled>
                  A carregar turma...
                </Button>
              ) : (
                <Menu>
                  <Menu.Trigger asChild className="w-full">
                    <Button variant="outline" size="md" className="w-full justify-between">
                      {selectedDestinationClass?.name ?? 'Escolher turma...'}
                      <ArrowRight size="18" />
                    </Button>
                  </Menu.Trigger>
                  <Menu.Items className="w-full w-(--radix-popper-anchor-width) p-1">
                    <ScrollArea className="max-h-72 overflow-y-auto no-scrollbar">
                      {requestMetadata?.classes
                        ?.filter((currentClass) => currentClass.name !== issuerOriginClassName)
                        .map((currentClass) => (
                          <Menu.Item
                            key={'dropdown-class-' + currentClass.name}
                            className="w-full"
                            onMouseEnter={() => togglePreview(currentClass, currentClass.slots)}
                            onMouseLeave={() => {
                              const persistentClass = selectedDestinationClass || issuerOriginClass
                              togglePreview(persistentClass, persistentClass?.slots)
                            }}
                            onSelect={() => {
                              setSelectedDestinationClass(currentClass)
                              togglePreview(currentClass, currentClass.slots)
                              addRequest(currentClass)
                            }}
                          >
                            {currentClass.name}
                          </Menu.Item>
                        ))}
                    </ScrollArea>
                  </Menu.Items>
                </Menu>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-y-4">
          <div className={`${hasStudentToExchange ? '' : 'hidden'}`}>
            <Popover open={studentDropdownOpen} onOpenChange={setStudentDropdownOpen}>
              <Popover.Trigger asChild>
                <Button
                  variant="outline"
                  size="md"
                  role="combobox"
                  aria-expanded={studentDropdownOpen}
                  className="w-full justify-between"
                >
                  {selectedDestinationStudent ? (
                    <span>{selectedDestinationStudent.name}</span>
                  ) : (
                    <span>Escolher estudante</span>
                  )}
                  <ChevronDown size="18" />
                </Button>
              </Popover.Trigger>
              <Popover.Content className="w-full w-(--radix-popper-anchor-width) p-0">
                <Command>
                  <CommandInput placeholder="Pesquisar por estudante" className="w-full" />

                  <ScrollArea className="max-h-72 overflow-y-auto rounded-sm">
                    <CommandList>
                      <CommandEmpty>Sem pessoas encontradas</CommandEmpty>
                    </CommandList>
                    <CommandGroup>
                      {exchangeableStudents.map((student) => (
                        <CommandItem
                          key={'dropdown-student-' + student.mecNumber}
                          className="w-full"
                          onSelect={() => {
                            if (requestBeforeStudentRef.current === null) {
                              const priorRequest = requests.get(courseInfo.id)
                              requestBeforeStudentRef.current = {
                                request: priorRequest ? { ...priorRequest } : undefined,
                              }
                            }
                            setRequests((previous) => {
                              const request = previous.get(courseInfo.id)
                              if (!request) return previous
                              const updated = new Map(previous)
                              updated.set(courseInfo.id, {
                                ...request,
                                other_student: student,
                                ...(student.classInfo
                                  ? {
                                      classNameRequesterGoesTo: student.classInfo.name,
                                      toClassId: student.classInfo.id,
                                    }
                                  : {}),
                              })
                              return updated
                            })

                            setSelectedDestinationStudent(student)
                            setStudentDropdownOpen(false)
                          }}
                        >
                          <p className="w-full">{student.name}</p>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </ScrollArea>
                </Command>
              </Popover.Content>
            </Popover>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
