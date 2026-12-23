import { useContext } from 'react'
import useSWR from 'swr'
import occurrenceService from '../api/services/occurrenceService'
import { CourseInfo } from '../@types'
import ConfigContext from '../contexts/ConfigContext'

/**
 * Compares the stored hashes of picked occurrences with their current hashes.
 * @param courseUnits Picked occurrences with stored hashes
 * @returns Map of occurrence IDs to current hashes for entries that differ
 */
const fetchAndVerifyCourseUnitHashes = async (courseUnits: CourseInfo[], academicYear: number) => {
  if (!courseUnits || courseUnits.length === 0) {
    return new Map<number, string>()
  }

  try {
    // Older planner selections may have been stored without an academic year.
    const occurrences = courseUnits.map(({ id, occurrenceYear }) => ({
      id,
      occurrenceYear: occurrenceYear ?? academicYear,
    }))
    const currentHashes = await occurrenceService.getHashes(occurrences)

    const mismatchedMap = new Map<number, string>()

    courseUnits.forEach((course) => {
      const backendHash = currentHashes[course.id]
      if (backendHash !== course.hash) {
        mismatchedMap.set(course.id, backendHash)
      }
    })

    return mismatchedMap
  } catch (error) {
    console.error('Failed to fetch or verify occurrence hashes:', error)
    throw error
  }
}

/**
 * Revalidates the hashes of picked occurrences using SWR.
 * @param courseUnits Picked occurrences to verify
 * @returns The occurrence hash mismatches, any error, and a function to trigger revalidation
 */
const useVerifyCourseUnitHashes = (courseUnits: CourseInfo[]) => {
  const { activeTerm } = useContext(ConfigContext)
  const academicYear = activeTerm?.year
  const { data, error, mutate } = useSWR(
    courseUnits.length > 0 && academicYear !== undefined
      ? (['verify-hashes', academicYear, courseUnits] as const)
      : null,
    ([, year, units]: readonly [string, number, CourseInfo[]]) => fetchAndVerifyCourseUnitHashes(units, year),
    {
      dedupingInterval: 3600000,
    },
  )

  return {
    mismatchedMap: data ?? new Map<number, string>(),
    error,
    mutate,
  }
}

export default useVerifyCourseUnitHashes
