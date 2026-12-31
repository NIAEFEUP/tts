import { MultipleOptions, Major, PickedCourses } from '../@types/index'
import API from './backend'
import { formatSchoolYear } from '../utils'
import type { ActiveTerm } from '../@types'
import {
  CURRENT_VISIT_KEY,
  clearStoragePreservingKeys,
  createVisitMarker,
  isVisitForTerm,
  parseStoredVisit,
} from './currentVisit'
import type { StoredVisit } from './currentVisit'
import { createPlannerState, parsePlannerState, type LocalPlannerDraft, type PlannerState } from './plannerState'

let currentActiveTerm: ActiveTerm | null = null
let termGeneration = 0

const PLANNER_DRAFT_KEY = 'niaefeup-tts.planner-draft'
const PLANNER_STORAGE_KEYS = [
  'niaefeup-tts.multiple-options',
  'niaefeup-tts.multiple-options.fetch-date',
  'niaefeup-tts.selected-option',
  'niaefeup-tts.selected-option.fetch-date',
  'niaefeup-tts.picked-courses',
  'niaefeup-tts.picked-courses.fetch-date',
]

const setActiveTerm = (term: ActiveTerm | null) => {
  const previous = currentActiveTerm
  currentActiveTerm = term

  if (term && (!previous || previous.year !== term.year || previous.semester !== term.semester)) {
    termGeneration += 1
  }
}

const getTermGeneration = () => termGeneration

const getCurrentVisit = (): StoredVisit | null => parseStoredVisit(localStorage.getItem(CURRENT_VISIT_KEY))

// A stale tab must not persist planner data after another tab moved the visit marker.
const canPersistPlannerData = () => currentActiveTerm === null || isVisitForTerm(getCurrentVisit(), currentActiveTerm)

const storeCurrentVisit = (term: ActiveTerm, preservePlannerData = false): boolean => {
  const storedVisit = getCurrentVisit()
  const sameTerm = isVisitForTerm(storedVisit, term)

  if (!sameTerm) {
    if (preservePlannerData) {
      clearStoragePreservingKeys(localStorage, [...PLANNER_STORAGE_KEYS, PLANNER_DRAFT_KEY])
    } else {
      localStorage.clear()
    }
  }

  localStorage.setItem(CURRENT_VISIT_KEY, JSON.stringify(createVisitMarker(term)))
  return !sameTerm
}

const isStorageValid = (key: string) => {
  const storedFetchDate = JSON.parse(localStorage.getItem(key + '.fetch-date'))
  if (storedFetchDate === null) return false
  return true
}

const writeStorage = (key: string, value: any) => {
  if (!canPersistPlannerData()) return
  localStorage.setItem(key, JSON.stringify(value))
  localStorage.setItem(key + '.fetch-date', JSON.stringify(new Date()))
}

const writeStorageInvalid = (key: string, INITIAL_VALUE?: any) => {
  if (!canPersistPlannerData()) return
  localStorage.setItem(key, JSON.stringify(INITIAL_VALUE))
  localStorage.setItem(key + '.fetch-date', null)
}

const getMultipleOptionsStorage = (): MultipleOptions => {
  const key = 'niaefeup-tts.multiple-options'
  const defaultValue = [
    {
      id: 0,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0031-fe0f-20e3.png',
      name: 'Horário 1',
      course_options: [],
    },
    {
      id: 1,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0032-fe0f-20e3.png',
      name: 'Horário 2',
      course_options: [],
    },
    {
      id: 2,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0033-fe0f-20e3.png',
      name: 'Horário 3',
      course_options: [],
    },
    {
      id: 3,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0034-fe0f-20e3.png',
      name: 'Horário 4',
      course_options: [],
    },
    {
      id: 4,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0035-fe0f-20e3.png',
      name: 'Horário 5',
      course_options: [],
    },
    {
      id: 5,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0036-fe0f-20e3.png',
      name: 'Horário 6',
      course_options: [],
    },
    {
      id: 6,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0037-fe0f-20e3.png',
      name: 'Horário 7',
      course_options: [],
    },
    {
      id: 7,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0038-fe0f-20e3.png',
      name: 'Horário 8',
      course_options: [],
    },
    {
      id: 8,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/0039-fe0f-20e3.png',
      name: 'Horário 9',
      course_options: [],
    },
    {
      id: 9,
      icon: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/1f51f.png',
      name: 'Horário 10',
      course_options: [],
    },
  ]

  try {
    if (isStorageValid(key)) {
      const multipleOptions: MultipleOptions = JSON.parse(localStorage.getItem(key))
      return multipleOptions
    } else {
      writeStorageInvalid(key, defaultValue)
      return defaultValue
    }
  } catch (error) {
    console.warn(error)
    return defaultValue
  }
}

const setMultipleOptionsStorage = (multipleOptions: MultipleOptions) => {
  const key = 'niaefeup-tts.multiple-options'
  writeStorage(key, multipleOptions)
}

const getCourseFilteredTeachersStorage = (selectedOption: number, courseUnitId: number) => {
  return getMultipleOptionsStorage()[selectedOption].course_options.find((option) => option.course_id === courseUnitId)
    .filteredTeachers
}

const getSelectedOptionStorage = () => {
  const key = 'niaefeup-tts.selected-option'

  let selectedOption = parseInt(localStorage.getItem(key))
  if (isNaN(selectedOption)) {
    selectedOption = 0
    writeStorageInvalid(key, selectedOption)
  }

  return selectedOption
}

const setSelectedOptionStorage = (selectedOption: number) => {
  const key = 'niaefeup-tts.selected-option'
  writeStorage(key, selectedOption)
}

const getSelectedMajorStorage = (): Major => {
  const key = 'niaefeup-tts.selected-major'
  return JSON.parse(localStorage.getItem(key)) || null
}

const setSelectedMajorStorage = (selectedMajor: Major): void => {
  const key = 'niaefeup-tts.selected-major'
  writeStorage(key, selectedMajor)
}

const getPickedCoursesStorage = (): PickedCourses => {
  const key = 'niaefeup-tts.picked-courses'
  const pickedCourses = JSON.parse(localStorage.getItem(key)) || []
  const multipleOptions = getMultipleOptionsStorage()
  if (multipleOptions.every((option) => option.course_options.length === 0) && pickedCourses.length > 0) {
    writeStorageInvalid(key, [])
    return []
  }
  return pickedCourses
}

const setPickedCoursesStorage = (pickedCourses: any): void => {
  const key = 'niaefeup-tts.picked-courses'
  writeStorage(key, pickedCourses)
}

const getLocalPlannerDraft = (): LocalPlannerDraft | null => {
  const storedDraft = localStorage.getItem(PLANNER_DRAFT_KEY)
  if (storedDraft) {
    try {
      const parsed = JSON.parse(storedDraft) as Partial<LocalPlannerDraft>
      const state =
        typeof parsed.state === 'object' && parsed.state !== null
          ? parsePlannerState(JSON.stringify(parsed.state))
          : null
      if (
        state &&
        typeof parsed.updatedAt === 'string' &&
        typeof parsed.deleted === 'boolean' &&
        !Number.isNaN(Date.parse(parsed.updatedAt))
      ) {
        return { state, updatedAt: parsed.updatedAt, deleted: parsed.deleted }
      }
    } catch (error) {
      console.warn('Could not read the local planner draft:', error)
    }
  }

  const state = createPlannerState(getSelectedOptionStorage(), getMultipleOptionsStorage(), getPickedCoursesStorage())
  const timestamps = PLANNER_STORAGE_KEYS.filter((key) => key.endsWith('.fetch-date')).flatMap((key) => {
    try {
      const timestamp = JSON.parse(localStorage.getItem(key))
      return typeof timestamp === 'string' && !Number.isNaN(Date.parse(timestamp)) ? [timestamp] : []
    } catch {
      return []
    }
  })

  if (timestamps.length === 0) return null
  return { state, updatedAt: timestamps.sort()[timestamps.length - 1], deleted: false }
}

const saveLocalPlannerDraft = (state: PlannerState, updatedAt: string, deleted = false): void => {
  localStorage.setItem(PLANNER_DRAFT_KEY, JSON.stringify({ state, updatedAt, deleted } satisfies LocalPlannerDraft))
}

const clearLocalPlannerDraft = (): void => {
  ;[...PLANNER_STORAGE_KEYS, PLANNER_DRAFT_KEY].forEach((key) => localStorage.removeItem(key))
}

//TODO: Implement this function
const updateBackendDataVersion = async (): Promise<void> => {
  const key = 'niaefeup-tts.info'

  //const currentVersion = ;
  const liveVersion = await API.getInfo()
  // If != versions, invalidate the others storages
  writeStorage(key, liveVersion)
}

const SHOW_EXCHANGE_ALERT_SESSION_KEY = 'niaefeup-tts.show-exchange-alert.session'

const setShowExchangeAlertStorage = (term: ActiveTerm): void => {
  const session = {
    year: formatSchoolYear(term.year),
    semester: String(term.semester),
  }
  localStorage.setItem(SHOW_EXCHANGE_ALERT_SESSION_KEY, JSON.stringify(session))
}

const getShowExchangeAlertStorage = (term: ActiveTerm): boolean => {
  const storedSession = localStorage.getItem(SHOW_EXCHANGE_ALERT_SESSION_KEY)

  if (storedSession === null) return true

  try {
    const lastSession = JSON.parse(storedSession)

    const currentYear = formatSchoolYear(term.year)
    const currentSemester = String(term.semester)

    if (currentYear !== String(lastSession.year) || currentSemester !== String(lastSession.semester)) {
      return true
    }
    return false
  } catch {
    return true
  }
}

const StorageAPI = {
  getMultipleOptionsStorage,
  setMultipleOptionsStorage,
  getSelectedOptionStorage,
  setSelectedOptionStorage,
  updateBackendDataVersion,
  getSelectedMajorStorage,
  setSelectedMajorStorage,
  getPickedCoursesStorage,
  setPickedCoursesStorage,
  getLocalPlannerDraft,
  saveLocalPlannerDraft,
  clearLocalPlannerDraft,
  getCourseFilteredTeachersStorage,
  getCurrentVisit,
  isVisitForTerm,
  setActiveTerm,
  getTermGeneration,
  storeCurrentVisit,
  getShowExchangeAlertStorage,
  setShowExchangeAlertStorage,
}

export default StorageAPI
