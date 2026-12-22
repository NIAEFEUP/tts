import { describe, expect, it } from 'bun:test'

import { academicYearAt } from '@/domain/services/academic-year'

describe('academicYearAt', () => {
  it('starts the academic year in August', () => {
    expect(academicYearAt(Date.parse('2026-08-01T00:00:00Z'))).toBe(2026)
  })

  it('keeps July in the academic year that began the previous August', () => {
    expect(academicYearAt(Date.parse('2026-07-31T23:59:59Z'))).toBe(2025)
  })

  it('counts January as the second half of the previous year', () => {
    expect(academicYearAt(Date.parse('2027-01-15T12:00:00Z'))).toBe(2026)
  })

  it('counts December as the first half of the same year', () => {
    expect(academicYearAt(Date.parse('2026-12-11T12:00:00Z'))).toBe(2026)
  })
})
