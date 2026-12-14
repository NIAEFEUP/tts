// Pure matching and repair planning for `catalog:sync-years` (the runnable
// entry is sync-course-unit-years.ts). Kept free of Postgres so the resolution
// order can be unit-tested: exact Sigarra id first, then occurrence identity
// for rows without an id, then a one-to-one legacy (courseId, acronym) match.

export type YearRepairFixtureUnit = {
  key: string
  courseId: number
  acronym: string
  courseUnitYear: number
  sigarraUcId: number | null
}

export type YearRepairFixtureOccurrence = {
  id: number
  year: number
  courseUnitKey: string
  courseId: number
}

export type YearRepairDbUnit = {
  id: number
  courseId: number
  acronym: string
  courseUnitYear: number
  sigarraUcId: number | null
}

export type YearRepairDbOccurrence = {
  id: number
  year: number
  courseUnitId: number
}

export type YearRepairPlan = {
  updates: Array<{ id: number; year: number }>
  alreadyCorrect: number
  unmatched: string[]
  conflicts: string[]
}

function naturalKey(courseId: number, acronym: string): string {
  return `${courseId}:${acronym}`
}

function unitLabel(unit: { acronym: string; courseId: number; sigarraUcId: number | null }): string {
  const sigarra = unit.sigarraUcId === null ? 'no sigarra uc' : `sigarra uc ${unit.sigarraUcId}`
  return `${unit.acronym} (course ${unit.courseId}, ${sigarra})`
}

export function planYearRepair({
  units,
  occurrences,
  rows,
  dbOccurrences,
}: {
  units: readonly YearRepairFixtureUnit[]
  occurrences: readonly YearRepairFixtureOccurrence[]
  rows: readonly YearRepairDbUnit[]
  dbOccurrences: readonly YearRepairDbOccurrence[]
}): YearRepairPlan {
  const rowsById = new Map(rows.map((row) => [row.id, row]))
  const rowsBySigarra = new Map<string, YearRepairDbUnit[]>()
  const legacyRowsByNatural = new Map<string, YearRepairDbUnit[]>()
  for (const row of rows) {
    if (row.sigarraUcId !== null) {
      const key = naturalKey(row.courseId, String(row.sigarraUcId))
      rowsBySigarra.set(key, [...(rowsBySigarra.get(key) ?? []), row])
    } else {
      const key = naturalKey(row.courseId, row.acronym)
      legacyRowsByNatural.set(key, [...(legacyRowsByNatural.get(key) ?? []), row])
    }
  }

  const fixtureOccurrencesByUnitKey = new Map<string, YearRepairFixtureOccurrence[]>()
  for (const occurrence of occurrences) {
    fixtureOccurrencesByUnitKey.set(occurrence.courseUnitKey, [
      ...(fixtureOccurrencesByUnitKey.get(occurrence.courseUnitKey) ?? []),
      occurrence,
    ])
  }
  const dbOccurrenceByKey = new Map(
    dbOccurrences.map((occurrence) => [`${occurrence.id}:${occurrence.year}`, occurrence]),
  )

  const claimsByRowId = new Map<number, YearRepairFixtureUnit[]>()
  const unmatched: string[] = []
  const conflicts: string[] = []

  const claim = (unit: YearRepairFixtureUnit, rowId: number) => {
    claimsByRowId.set(rowId, [...(claimsByRowId.get(rowId) ?? []), unit])
  }

  for (const unit of units) {
    const label = unitLabel(unit)

    // 1. Exact match on the Sigarra id the fixture carries.
    if (unit.sigarraUcId !== null) {
      const exact = rowsBySigarra.get(naturalKey(unit.courseId, String(unit.sigarraUcId))) ?? []
      if (exact.length > 1) {
        conflicts.push(`${label}: several rows carry that Sigarra id — ids ${exact.map((row) => row.id).join(', ')}`)
        continue
      }
      if (exact.length === 1) {
        claim(unit, exact[0]!.id)
        continue
      }
    }

    // 2. Legacy rows (no sigarraUcId yet): surviving occurrences identify the
    //    row when their (id, year) identity maps to exactly one legacy row.
    const identityRowIds = new Set<number>()
    for (const occurrence of fixtureOccurrencesByUnitKey.get(unit.key) ?? []) {
      const stored = dbOccurrenceByKey.get(`${occurrence.id}:${occurrence.year}`)
      if (!stored) continue
      const row = rowsById.get(stored.courseUnitId)
      if (!row || row.sigarraUcId !== null || row.courseId !== unit.courseId) continue
      identityRowIds.add(row.id)
    }
    if (identityRowIds.size > 1) {
      conflicts.push(`${label}: existing occurrences point to rows ${[...identityRowIds].join(', ')}`)
      continue
    }
    if (identityRowIds.size === 1) {
      claim(unit, [...identityRowIds][0]!)
      continue
    }

    // 3. One-to-one legacy natural-key fallback, kept for rows with no
    //    occurrences to identify them.
    const exactKey = naturalKey(unit.courseId, unit.acronym)
    let naturalRows = legacyRowsByNatural.get(exactKey) ?? []
    if (naturalRows.length === 0 && unit.acronym.includes('.')) {
      naturalRows = legacyRowsByNatural.get(naturalKey(unit.courseId, unit.acronym.replaceAll('.', '_'))) ?? []
    }
    if (naturalRows.length > 1) {
      conflicts.push(
        `${label}: ambiguous (courseId, acronym) match — database rows ${naturalRows.map((row) => row.id).join(', ')}`,
      )
      continue
    }
    if (naturalRows.length === 1) {
      claim(unit, naturalRows[0]!.id)
      continue
    }

    unmatched.push(label)
  }

  const updates: Array<{ id: number; year: number }> = []
  let alreadyCorrect = 0
  for (const [rowId, unitsClaiming] of claimsByRowId) {
    if (unitsClaiming.length > 1) {
      conflicts.push(
        `CourseUnit ${rowId} matches multiple fixture units: ` +
          unitsClaiming.map((unit) => `${unit.acronym} (sigarra uc ${unit.sigarraUcId})`).join(', '),
      )
      continue
    }
    const unit = unitsClaiming[0]!
    const row = rowsById.get(rowId)!
    if (row.courseUnitYear !== unit.courseUnitYear) updates.push({ id: rowId, year: unit.courseUnitYear })
    else alreadyCorrect++
  }

  return { updates, alreadyCorrect, unmatched, conflicts }
}
