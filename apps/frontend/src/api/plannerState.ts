import type { CourseInfo, MultipleOptions, Option } from '../@types'

export type PlannerState = {
  selectedOption: number
  options: Array<Omit<Option, 'icon'>>
  pickedCourses: Array<Omit<CourseInfo, 'classes'>>
}

export type LocalPlannerDraft = {
  state: PlannerState
  updatedAt: string
  deleted: boolean
}

export type RemotePlannerDraft = {
  state: string
  updatedAt: string
}

export type PlannerDraftActions = {
  save: (state: string) => Promise<RemotePlannerDraft>
  clear: () => Promise<void>
}

const defaultOptionNames = Array.from({ length: 10 }, (_, index) => `Horário ${index + 1}`)

export const createPlannerState = (
  selectedOption: number,
  options: MultipleOptions,
  pickedCourses: CourseInfo[],
): PlannerState => ({
  selectedOption,
  options: options.map(({ icon: _icon, ...option }) => option),
  pickedCourses: pickedCourses.map(({ classes: _classes, ...course }) => course),
})

export const hasPlannerData = (state: PlannerState): boolean =>
  state.selectedOption !== 0 ||
  state.pickedCourses.length > 0 ||
  state.options.length !== defaultOptionNames.length ||
  state.options.some(
    (option, index) =>
      option.name !== defaultOptionNames[index] || option.course_options.length > 0 || option.id !== index,
  )

export const hasPickedClassesOrCourses = (state: PlannerState): boolean =>
  state.pickedCourses.length > 0 || state.options.some((option) => option.course_options.length > 0)

export const serializePlannerState = (state: PlannerState): string => JSON.stringify(state)

export const parsePlannerState = (value: string): PlannerState | null => {
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed !== 'object' || parsed === null) return null

    const candidate = parsed as Record<string, unknown>
    if (
      typeof candidate.selectedOption !== 'number' ||
      !Number.isInteger(candidate.selectedOption) ||
      !Array.isArray(candidate.options) ||
      !Array.isArray(candidate.pickedCourses)
    ) {
      return null
    }

    const options = candidate.options as unknown[]
    const pickedCourses = candidate.pickedCourses as unknown[]
    if (
      options.some(
        (option) =>
          typeof option !== 'object' ||
          option === null ||
          typeof (option as Record<string, unknown>).id !== 'number' ||
          typeof (option as Record<string, unknown>).name !== 'string' ||
          !Array.isArray((option as Record<string, unknown>).course_options),
      ) ||
      pickedCourses.some(
        (course) =>
          typeof course !== 'object' ||
          course === null ||
          typeof (course as Record<string, unknown>).id !== 'number' ||
          typeof (course as Record<string, unknown>).name !== 'string',
      )
    ) {
      return null
    }

    return {
      selectedOption: candidate.selectedOption,
      options: options as PlannerState['options'],
      pickedCourses: pickedCourses as PlannerState['pickedCourses'],
    }
  } catch {
    return null
  }
}

export const restorePlannerOptions = (options: PlannerState['options']): MultipleOptions =>
  options.map((option) => ({ ...option, icon: '' }))

export const reconcilePlannerDraft = async (
  local: LocalPlannerDraft | null,
  remote: RemotePlannerDraft | null,
  actions: PlannerDraftActions,
): Promise<LocalPlannerDraft | null> => {
  if (local?.deleted && (!remote || Date.parse(local.updatedAt) > Date.parse(remote.updatedAt))) {
    await actions.clear()
    return { state: local.state, updatedAt: local.updatedAt, deleted: true }
  }

  if (
    local &&
    !local.deleted &&
    hasPlannerData(local.state) &&
    (!remote || Date.parse(local.updatedAt) > Date.parse(remote.updatedAt))
  ) {
    const saved = await actions.save(serializePlannerState(local.state))
    return { state: local.state, updatedAt: saved.updatedAt, deleted: false }
  }

  if (remote) {
    const state = parsePlannerState(remote.state)
    if (state) return { state, updatedAt: remote.updatedAt, deleted: false }
  }

  return local?.deleted ? null : local
}
