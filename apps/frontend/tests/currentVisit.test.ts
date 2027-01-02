import { describe, expect, it } from 'bun:test'

import {
  clearStoragePreservingKeys,
  createVisitMarker,
  isVisitForTerm,
  parseStoredVisit,
  visitMarkerTerm,
} from '../src/api/currentVisit'

describe('current visit markers', () => {
  const term = { year: 2026, semester: 1 } as const

  it('accepts legacy year labels and numeric semesters for the same term', () => {
    const legacy = parseStoredVisit(JSON.stringify({ year: '2026/26', semester: 1 }))

    expect(isVisitForTerm(legacy, term)).toBe(true)
  })

  it('accepts the current marker format', () => {
    const current = parseStoredVisit(JSON.stringify(createVisitMarker(term)))

    expect(isVisitForTerm(current, term)).toBe(true)
  })

  it('rejects markers from another term or malformed storage', () => {
    expect(isVisitForTerm({ year: '2025/26', semester: '2' }, term)).toBe(false)
    expect(isVisitForTerm({ year: '2026/27', semester: '2' }, term)).toBe(false)
    expect(isVisitForTerm(parseStoredVisit('not json'), term)).toBe(false)
    expect(isVisitForTerm(parseStoredVisit(null), term)).toBe(false)
  })

  it('writes the normalized academic year label and string semester', () => {
    expect(createVisitMarker(term)).toEqual({ year: '2026/27', semester: '1' })
  })

  it('reads the active term back from current and legacy markers', () => {
    expect(visitMarkerTerm(parseStoredVisit(JSON.stringify(createVisitMarker(term))))).toEqual(term)
    expect(visitMarkerTerm({ year: '2025/25', semester: 2 })).toEqual({ year: 2025, semester: 2 })
    expect(visitMarkerTerm({ year: '2025/26', semester: 3 })).toBeNull()
    expect(visitMarkerTerm(null)).toBeNull()
  })

  it('clears per-device data while preserving the local planner draft', () => {
    const values = new Map([
      ['niaefeup-tts.planner-draft', '{"updatedAt":"2026-12-01T10:00:00Z"}'],
      ['niaefeup-tts.multiple-options', '[]'],
      ['niaefeup-tts.theme', 'dark'],
    ])
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      clear: () => values.clear(),
    }

    clearStoragePreservingKeys(storage, ['niaefeup-tts.planner-draft', 'niaefeup-tts.multiple-options'])

    expect(values.get('niaefeup-tts.planner-draft')).toBe('{"updatedAt":"2026-12-01T10:00:00Z"}')
    expect(values.get('niaefeup-tts.multiple-options')).toBe('[]')
    expect(values.has('niaefeup-tts.theme')).toBe(false)
  })
})
