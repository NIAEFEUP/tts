import { describe, expect, it } from 'bun:test'

import { parseSyncClassesArgs } from '@/scripts/sync-classes'

describe('catalog:sync-classes arguments', () => {
  it('parses the year and course filter', () => {
    expect(parseSyncClassesArgs(['--year', '2026', '--courses', '22841, 22862,10861'])).toEqual({
      year: 2026,
      courseIds: [22841, 22862, 10861],
    })
  })

  it('defaults to every course', () => {
    expect(parseSyncClassesArgs(['--year', '2026'])).toEqual({ year: 2026, courseIds: undefined })
  })

  it('deduplicates repeated course ids', () => {
    expect(parseSyncClassesArgs(['--year', '2026', '--courses', '10861,10861']).courseIds).toEqual([10861])
  })

  it('rejects a missing year and unknown or malformed flags', () => {
    expect(() => parseSyncClassesArgs([])).toThrow('--year is required')
    expect(() => parseSyncClassesArgs(['--year', 'abcd'])).toThrow('--year expects a positive integer')
    expect(() => parseSyncClassesArgs(['--year', '2026', '--courses', ''])).toThrow('--courses expects')
    expect(() => parseSyncClassesArgs(['--year', '2026', '--courses', '0'])).toThrow('--courses expects')
    expect(() => parseSyncClassesArgs(['--year', '2026', '--wat'])).toThrow('Unknown argument')
    expect(() => parseSyncClassesArgs(['--year'])).toThrow('--year expects a value')
  })
})
