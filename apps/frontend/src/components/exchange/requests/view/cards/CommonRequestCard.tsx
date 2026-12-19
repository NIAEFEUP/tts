import { Dispatch, SetStateAction, useContext, useEffect, useRef, useState } from 'react'
import { ClassDescriptor } from '../../../../../@types'
import ExchangeRequestCommonContext, {
  CommonExchangeRequest,
} from '../../../../../contexts/ExchangeRequestCommonContext'
import ScheduleContext from '../../../../../contexts/ScheduleContext'
import useSchedule from '../../../../../hooks/useSchedule'
import { toast } from '../../../../ui/new/toaster'
import { StudentRequestCardStatus } from '../../../../../utils/requests'

type Props = {
  children: React.ReactNode
  request: CommonExchangeRequest
  hiddenRequests: Set<string | number>
  setHiddenRequests: Dispatch<SetStateAction<Set<string | number>>>
  chosenRequest: CommonExchangeRequest | null
  setChosenRequest: Dispatch<SetStateAction<CommonExchangeRequest | null>>
  type: string
}

export const CommonRequestCard = ({
  children,
  request,
  hiddenRequests,
  setHiddenRequests,
  chosenRequest,
  setChosenRequest,
  type,
}: Props) => {
  const { exchangeSchedule, setExchangeSchedule } = useContext(ScheduleContext)
  const [open, setOpen] = useState<boolean>(false)
  const [selectedOptions, setSelectedOptions] = useState<Map<string, boolean>>(new Map())
  const [selectAll, setSelectAll] = useState<boolean>(true)
  const [requestStatus, setRequestStatus] = useState<StudentRequestCardStatus | undefined>(undefined)
  const [currRequest, setCurrRequest] = useState<CommonExchangeRequest | null>(request)
  const originalSchedule = useSchedule()
  const wasOpenRef = useRef(false)
  const previewStateRef = useRef({ request, chosenRequest, originalSchedule: originalSchedule.schedule })

  const hide = () => {
    const newHidden = new Set(hiddenRequests)
    newHidden.add(request.id)
    setHiddenRequests(newHidden)
    toast({
      title: 'Pedido escondido',
      description: 'O pedido foi escondido da lista de pedidos.',
    })
  }

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true
      setChosenRequest(request)
      togglePreview(selectedOptions)
      return
    }

    // Restore only when this card was the one showing a preview and it still
    // owns the chosen request. A card that mounts closed (late metadata) or
    // closes after another card took over must not clear the new preview.
    if (wasOpenRef.current) {
      wasOpenRef.current = false
      if (chosenRequest === null || chosenRequest.id === request.id) {
        setExchangeSchedule(originalSchedule.schedule)
      }
    }
  }, [open])

  // A card can be removed while open (e.g. filters change). Its [open] effect
  // never sees `false`, so release the preview on unmount — but only if this
  // card still owns it, so closed cards cannot restore another card's preview.
  useEffect(() => {
    previewStateRef.current = { request, chosenRequest, originalSchedule: originalSchedule.schedule }
  }, [request, chosenRequest, originalSchedule.schedule])

  useEffect(
    () => () => {
      const { request: ownedRequest, chosenRequest: chosen, originalSchedule: baseline } = previewStateRef.current
      if (!wasOpenRef.current || (chosen !== null && chosen.id !== ownedRequest.id)) return
      setExchangeSchedule(baseline)
      setChosenRequest(null)
    },
    [setChosenRequest, setExchangeSchedule],
  )

  useEffect(() => {
    setCurrRequest(request)
    if (!request) return

    const ucs = new Set(request.options?.map((option) => option.course_info.acronym))

    const newSelectedOptions = new Map()
    ucs.forEach((acronym) => {
      newSelectedOptions.set(acronym, true)
    })

    setSelectedOptions(newSelectedOptions)
  }, [request])

  const handleSelectAll = () => {
    const allSelected = !selectAll
    setSelectAll(allSelected)

    for (const key of selectedOptions.keys()) {
      selectedOptions.set(key, allSelected)
    }

    const newSelectedOptions = new Map(selectedOptions)
    setSelectedOptions(newSelectedOptions)
    togglePreview(newSelectedOptions)
  }

  const togglePreview = (updatedOptions: Map<string, boolean>) => {
    const anySelected = Array.from(updatedOptions.values()).some((value) => value)

    // Schedule with courses that are not selected
    const newExchangeSchedule = originalSchedule?.schedule?.filter((classDescriptor: ClassDescriptor) => {
      return !updatedOptions.get(classDescriptor.courseInfo.acronym)
    })

    if (!exchangeSchedule) return

    if (anySelected) {
      request.options.forEach((option) => {
        if (updatedOptions.get(option.course_info.acronym) === true) {
          const matchingClass =
            type === 'directexchange' ? option.class_participant_goes_to : option.class_issuer_goes_from
          if (!matchingClass) return
          matchingClass.slots.forEach((slot) => {
            newExchangeSchedule.push({
              courseInfo: option.course_info,
              classInfo: {
                id: matchingClass.id,
                name: matchingClass.name,
                filteredTeachers: [],
                slots: [slot],
              },
            })
          })
        }
      })

      if (open) setExchangeSchedule(newExchangeSchedule)
    } else {
      if (open) setExchangeSchedule(originalSchedule.schedule)
    }
  }

  return (
    <ExchangeRequestCommonContext.Provider
      value={{
        request: currRequest,
        setRequest: setCurrRequest,
        hiddenRequests: hiddenRequests,
        setHiddenRequests: setHiddenRequests,
        chosenRequest: chosenRequest,
        setChosenRequest: setChosenRequest,
        exchangeSchedule: exchangeSchedule,
        selectAll: selectAll,
        setSelectAll: setSelectAll,
        selectedOptions: selectedOptions,
        setSelectedOptions: setSelectedOptions,
        open: open,
        setOpen: setOpen,
        togglePreview: togglePreview,
        hide: hide,
        handleSelectAll: handleSelectAll,
        requestStatus: requestStatus,
        setRequestStatus: setRequestStatus,
      }}
    >
      {children}
    </ExchangeRequestCommonContext.Provider>
  )
}
