import { useContext, useEffect, useRef, useState } from 'react'
import { CourseInfo, MultipleOptions } from '../@types'
import StorageAPI from '../api/storage'
import MultipleOptionsContext from './MultipleOptionsContext'
import { ThemeContext } from './ThemeContext'
import { useDarkMode } from '../hooks'
import useSession from '../hooks/useSession'
import useCourses from '../hooks/useCourses'
import SessionContext from './SessionContext'
import MajorContext from './MajorContext'
import CourseContext from './CourseContext'
import ConflictsContext from './ConflictsContext'
import ConfigContext from './ConfigContext'
import { createVisitMarker } from '../api/currentVisit'
import plannerStateService from '../api/services/plannerStateService'
import {
  createPlannerState,
  hasPickedClassesOrCourses,
  hasPlannerData,
  reconcilePlannerDraft,
  restorePlannerOptions,
  serializePlannerState,
  type PlannerState,
} from '../api/plannerState'

type Props = {
  children: React.JSX.Element
}

const CombinedProvider = ({ children }: Props): React.JSX.Element => {
  const { activeTerm } = useContext(ConfigContext)
  const [initialStoredVisit] = useState(() => StorageAPI.getCurrentVisit())
  const stateVisitRef = useRef(initialStoredVisit)
  const [coursesInfo, setCoursesInfo] = useState([])
  const [pickedCourses, setPickedCourses] = useState<CourseInfo[]>(StorageAPI.getPickedCoursesStorage())
  const [checkboxedCourses, setCheckboxedCourses] = useState<CourseInfo[]>(StorageAPI.getPickedCoursesStorage())
  const [ucsModalOpen, setUcsModalOpen] = useState<boolean>(false)

  //TODO: Looks suspicious
  const [choosingNewCourse, setChoosingNewCourse] = useState<boolean>(false)

  const [enabled, setEnabled] = useDarkMode() // TODO (Process-ing): Stop using a hook (who smoked here?)
  const [multipleOptions, setMultipleOptionsState] = useState<MultipleOptions>(StorageAPI.getMultipleOptionsStorage())

  const [selectedOption, setSelectedOptionState] = useState<number>(StorageAPI.getSelectedOptionStorage())

  const { signedIn: userSignedIn, user, isLoading: isSessionLoading, forceScheduleRevalidation } = useSession()
  const [plannerReady, setPlannerReady] = useState(false)
  const syncGenerationRef = useRef(0)
  const syncReadyRef = useRef(false)
  const currentYearRef = useRef<number | null>(null)
  const signedInRef = useRef(userSignedIn)
  const latestStateRef = useRef<PlannerState>(
    createPlannerState(StorageAPI.getSelectedOptionStorage(), StorageAPI.getMultipleOptionsStorage(), pickedCourses),
  )
  const latestStateStringRef = useRef(serializePlannerState(latestStateRef.current))
  const syncedStateStringRef = useRef(latestStateStringRef.current)
  const hasCourseDataRef = useRef(hasPickedClassesOrCourses(latestStateRef.current))
  const pendingWriteRef = useRef(false)
  const pendingDeleteRef = useRef(false)
  const plannerClearRequestedRef = useRef(false)
  const writeTimerRef = useRef<number | null>(null)
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve())

  latestStateRef.current = createPlannerState(selectedOption, multipleOptions, pickedCourses)
  latestStateStringRef.current = serializePlannerState(latestStateRef.current)
  currentYearRef.current = activeTerm?.year ?? null
  signedInRef.current = userSignedIn

  // Load the course catalog once, only after the session resolves and the user is
  // signed in. The hook keys off `enabled` so signed-out visitors fire no request.
  // Failures are surfaced inline in the picker (see MajorSearchCombobox), not as a
  // toast — SWR retries mean a toast here would fire once per retry.
  const {
    majors,
    error: majorsError,
    loading: majorsLoading,
    isValidating: majorsValidating,
    retry: retryMajors,
  } = useCourses({
    enabled: userSignedIn,
  })

  const [conflictSeverity, setConflictSeverity] = useState<boolean>(false)
  const [tClassConflicts, setTClassConflicts] = useState<boolean>(false)
  const [hasSomeConflict, setHasSomeConflict] = useState<boolean>(false)

  useEffect(() => {
    StorageAPI.setActiveTerm(activeTerm)
  }, [activeTerm?.year, activeTerm?.semester])

  // Reconcile before changing the visit marker: the old local draft may be the
  // only copy of a planner that has not yet been uploaded.
  useEffect(() => {
    if (!activeTerm) return

    const generation = ++syncGenerationRef.current
    syncReadyRef.current = false
    setPlannerReady(false)
    if (writeTimerRef.current !== null) window.clearTimeout(writeTimerRef.current)
    writeTimerRef.current = null

    const renderedState = latestStateRef.current
    const renderedStateString = latestStateStringRef.current
    const storedVisit = StorageAPI.getCurrentVisit()
    const staleTab =
      StorageAPI.isVisitForTerm(storedVisit, activeTerm) &&
      !StorageAPI.isVisitForTerm(stateVisitRef.current, activeTerm)
    const initialState = staleTab
      ? createPlannerState(0, StorageAPI.getMultipleOptionsStorage(), StorageAPI.getPickedCoursesStorage())
      : renderedState
    let localDraft = StorageAPI.getLocalPlannerDraft()
    if (!localDraft && !staleTab && hasPlannerData(initialState)) {
      localDraft = {
        state: initialState,
        updatedAt: new Date().toISOString(),
        deleted: false,
      }
      StorageAPI.saveLocalPlannerDraft(localDraft.state, localDraft.updatedAt)
    }

    const finish = (state: PlannerState | null, updatedAt?: string, deleted = false) => {
      if (generation !== syncGenerationRef.current) return

      StorageAPI.storeCurrentVisit(activeTerm, true)
      stateVisitRef.current = createVisitMarker(activeTerm)

      const finalState = state ?? initialState
      const options = restorePlannerOptions(finalState.options)
      setMultipleOptionsState(options)
      setSelectedOptionState(finalState.selectedOption)
      setPickedCourses(finalState.pickedCourses)
      setCheckboxedCourses(finalState.pickedCourses)
      StorageAPI.setMultipleOptionsStorage(options)
      StorageAPI.setSelectedOptionStorage(finalState.selectedOption)
      StorageAPI.setPickedCoursesStorage(finalState.pickedCourses)

      if (state && updatedAt && deleted) StorageAPI.clearLocalPlannerDraft()
      else if (state && updatedAt) StorageAPI.saveLocalPlannerDraft(state, updatedAt)

      syncedStateStringRef.current = serializePlannerState(finalState)
      hasCourseDataRef.current = hasPickedClassesOrCourses(finalState)
      syncReadyRef.current = true
      setPlannerReady(true)
    }

    if (!userSignedIn) {
      finish(localDraft?.state ?? initialState, localDraft?.updatedAt, localDraft?.deleted)
      return
    }

    void (async () => {
      try {
        const remote = await plannerStateService.get(activeTerm.year)
        if (generation !== syncGenerationRef.current) return
        if (latestStateStringRef.current !== renderedStateString) {
          const currentState = latestStateRef.current
          const deleted = hasPickedClassesOrCourses(initialState) && !hasPickedClassesOrCourses(currentState)
          localDraft = {
            state: currentState,
            updatedAt: new Date().toISOString(),
            deleted,
          }
          StorageAPI.saveLocalPlannerDraft(localDraft.state, localDraft.updatedAt, deleted)
        }
        const reconciled = await reconcilePlannerDraft(localDraft, remote, {
          save: (state) => plannerStateService.save(activeTerm.year, state),
          clear: () => plannerStateService.clear(activeTerm.year),
        })
        if (generation !== syncGenerationRef.current) return
        finish(reconciled?.state ?? null, reconciled?.updatedAt, reconciled?.deleted)
      } catch (error) {
        console.warn('Could not sync planner state; keeping the local draft:', error)
        finish(localDraft?.state ?? initialState, localDraft?.updatedAt, localDraft?.deleted)
      }
    })()
  }, [activeTerm?.year, activeTerm?.semester, userSignedIn])

  const flushPlannerWrite = () => {
    const year = currentYearRef.current
    if (!syncReadyRef.current || !signedInRef.current || year === null || !pendingWriteRef.current) return

    const state = latestStateRef.current
    const stateString = latestStateStringRef.current
    const deleted = pendingDeleteRef.current
    const write = writeQueueRef.current.then(async () => {
      if (deleted) {
        await plannerStateService.clear(year)
        if (latestStateStringRef.current === stateString) {
          StorageAPI.clearLocalPlannerDraft()
          pendingWriteRef.current = false
          pendingDeleteRef.current = false
        }
        return
      }

      const saved = await plannerStateService.save(year, stateString)
      if (latestStateStringRef.current === stateString) {
        StorageAPI.saveLocalPlannerDraft(state, saved.updatedAt)
        pendingWriteRef.current = false
        pendingDeleteRef.current = false
      }
    })
    writeQueueRef.current = write.then(
      () => undefined,
      (error) => {
        console.warn('Could not sync planner state; the local draft was kept:', error)
      },
    )
    void write.catch(() => {})
  }

  useEffect(() => {
    if (!plannerReady) return

    const state = latestStateRef.current
    const stateString = latestStateStringRef.current
    const clearRequested = plannerClearRequestedRef.current
    if (stateString === syncedStateStringRef.current && !clearRequested) return

    plannerClearRequestedRef.current = false
    const deleted = clearRequested || (hasCourseDataRef.current && !hasPickedClassesOrCourses(state))
    const updatedAt = new Date().toISOString()
    StorageAPI.saveLocalPlannerDraft(state, updatedAt, deleted)
    syncedStateStringRef.current = stateString
    hasCourseDataRef.current = hasPickedClassesOrCourses(state)
    pendingWriteRef.current = userSignedIn && (deleted || hasPlannerData(state))
    pendingDeleteRef.current = deleted

    if (writeTimerRef.current !== null) window.clearTimeout(writeTimerRef.current)
    writeTimerRef.current = null
    if (!pendingWriteRef.current) return

    writeTimerRef.current = window.setTimeout(() => {
      writeTimerRef.current = null
      flushPlannerWrite()
    }, 500)
  }, [multipleOptions, selectedOption, pickedCourses, plannerReady, userSignedIn])

  useEffect(() => {
    const flushOnPageHide = () => {
      if (!pendingWriteRef.current || !signedInRef.current || currentYearRef.current === null) return
      if (writeTimerRef.current !== null) window.clearTimeout(writeTimerRef.current)
      writeTimerRef.current = null
      if (pendingDeleteRef.current) {
        void plannerStateService.clearOnPageHide(currentYearRef.current).catch((error) => {
          console.warn('Could not clear planner state before leaving; the local tombstone was kept:', error)
        })
      } else {
        const state = latestStateRef.current
        const stateString = latestStateStringRef.current
        void plannerStateService
          .saveOnPageHide(currentYearRef.current, stateString)
          .then((saved) => {
            if (latestStateStringRef.current === stateString) {
              StorageAPI.saveLocalPlannerDraft(state, saved.updatedAt)
            }
          })
          .catch((error) => {
            console.warn('Could not flush planner state before leaving; the local draft was kept:', error)
          })
      }
    }

    window.addEventListener('pagehide', flushOnPageHide)
    return () => {
      window.removeEventListener('pagehide', flushOnPageHide)
      if (writeTimerRef.current !== null) window.clearTimeout(writeTimerRef.current)
      flushOnPageHide()
    }
  }, [])

  const setMultipleOptions = (
    newMultipleOptions: MultipleOptions | ((prevMultipleOptions: MultipleOptions) => MultipleOptions),
  ) => {
    if (newMultipleOptions instanceof Function) newMultipleOptions = newMultipleOptions(multipleOptions)

    setMultipleOptionsState(newMultipleOptions)
    StorageAPI.setMultipleOptionsStorage(newMultipleOptions)
  }

  const setSelectedOption = (newOption: number | ((prevOption: number) => number)) => {
    if (newOption instanceof Function) newOption = newOption(selectedOption)

    setSelectedOptionState(newOption)
    StorageAPI.setSelectedOptionStorage(newOption)
  }

  const markPlannerCleared = () => {
    plannerClearRequestedRef.current = true
  }

  return (
    <SessionContext.Provider
      value={{
        signedIn: userSignedIn,
        user,
        isSessionLoading,
        forceScheduleRevalidation,
      }}
    >
      <ThemeContext.Provider value={{ enabled, setEnabled }}>
        <MajorContext.Provider value={{ majors, majorsError, majorsLoading, majorsValidating, retryMajors }}>
          <CourseContext.Provider
            value={{
              pickedCourses,
              setPickedCourses,
              coursesInfo,
              setCoursesInfo,
              checkboxedCourses,
              setCheckboxedCourses,
              markPlannerCleared,
              choosingNewCourse,
              setChoosingNewCourse,
              ucsModalOpen,
              setUcsModalOpen,
            }}
          >
            <MultipleOptionsContext.Provider
              value={{
                multipleOptions,
                setMultipleOptions,
                selectedOption,
                setSelectedOption,
              }}
            >
              <ConflictsContext.Provider
                value={{
                  conflictSeverity,
                  setConflictSeverity,
                  tClassConflicts,
                  setTClassConflicts,
                  hasSomeConflict,
                  setHasSomeConflict,
                }}
              >
                {children}
              </ConflictsContext.Provider>
            </MultipleOptionsContext.Provider>
          </CourseContext.Provider>
        </MajorContext.Provider>
      </ThemeContext.Provider>
    </SessionContext.Provider>
  )
}

export default CombinedProvider
