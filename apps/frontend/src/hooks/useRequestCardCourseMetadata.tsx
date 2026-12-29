import { useContext, useMemo } from 'react'
import useSWR from 'swr'
import type { Student } from '../@types'
import exchangeRequestService from '../api/services/exchangeRequestService'
import occurrenceService from '../api/services/occurrenceService'
import ConfigContext from '../contexts/ConfigContext'

type Options = {
  includeStudents?: boolean
}

/**
 * Retrieves occurrence exchange metadata (course unit, classes, period) and,
 * when requested, the enrolled student roster joined with those classes.
 */
export default (occurrenceId?: number, year?: number, options?: Options) => {
  const { activeTerm, isConfigLoading, configError, retryConfig } = useContext(ConfigContext)
  const usesConfigYear = year === undefined
  const resolvedYear = year ?? activeTerm?.year
  const includeStudents = options?.includeStudents ?? false

  const {
    data: metadata,
    error: metadataError,
    isLoading,
    isValidating,
    mutate,
  } = useSWR(
    occurrenceId && resolvedYear !== undefined
      ? (['v1/occurrences', occurrenceId, 'exchange-metadata', resolvedYear] as const)
      : null,
    ([, id, , requestYear]) => exchangeRequestService.getExchangeMetadata(id, requestYear),
  )

  const { data: rawStudents, isLoading: isLoadingStudents } = useSWR(
    occurrenceId && includeStudents && resolvedYear !== undefined
      ? (['v1/occurrences', occurrenceId, 'students', resolvedYear] as const)
      : null,
    ([, id, , requestYear]) => occurrenceService.getStudents(id, requestYear),
  )

  const students = useMemo<Student[] | undefined>(() => {
    if (!rawStudents) return undefined
    const classesById = new Map((metadata?.classes ?? []).map((classInfo) => [classInfo.id, classInfo]))
    return rawStudents.map((student) => ({
      userId: student.id,
      name: student.name,
      mecNumber: Number(student.id),
      classInfo: classesById.get(student.classId),
    }))
  }, [rawStudents, metadata?.classes])

  const data = useMemo(() => (metadata ? { ...metadata, students } : undefined), [metadata, students])
  const waitingForConfig = usesConfigYear && Boolean(occurrenceId) && isConfigLoading

  return {
    data,
    isLoading: isLoading || waitingForConfig || (includeStudents && isLoadingStudents),
    isValidating: isValidating || (usesConfigYear && configError !== null && isConfigLoading),
    error: metadataError ?? (usesConfigYear ? configError : null) ?? null,
    refresh: usesConfigYear && configError ? retryConfig : mutate,
  }
}
