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

type Props = {
  children: React.JSX.Element
}

const CombinedProvider = ({ children }: Props) => {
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

  // The active term comes from the backend (manual admin setting), so this
  // visit's storage invalidation runs once it loads. Compare against the term
  // represented by this tab's in-memory state: another tab may already have
  // cleared storage for the new term while this tab still holds the previous state.
  useEffect(() => {
    if (!activeTerm) return

    const sameTermAsState = StorageAPI.isVisitForTerm(stateVisitRef.current, activeTerm)
    const cleared = StorageAPI.storeCurrentVisit(activeTerm)
    stateVisitRef.current = createVisitMarker(activeTerm)
    if (sameTermAsState && !cleared) return

    setCoursesInfo([])
    setPickedCourses(StorageAPI.getPickedCoursesStorage())
    setCheckboxedCourses(StorageAPI.getPickedCoursesStorage())
    setMultipleOptionsState(StorageAPI.getMultipleOptionsStorage())
    setSelectedOptionState(StorageAPI.getSelectedOptionStorage())
  }, [activeTerm?.year, activeTerm?.semester])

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
