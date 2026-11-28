import { describe, expect, it } from 'bun:test'

import { selectRelevantPeriod } from '@/domain/services/select-relevant-period'

const NOW = Date.parse('2025-09-10T00:00:00Z')

const period = (id: string, start: string, end: string) => ({
  id,
  startsAt: new Date(start),
  endsAt: new Date(end),
})

describe('selectRelevantPeriod', () => {
  it('returns the period open now', () => {
    const open = period('open', '2025-09-01T00:00:00Z', '2025-09-15T00:00:00Z')
    const later = period('later', '2026-02-01T00:00:00Z', '2026-02-15T00:00:00Z')

    expect(selectRelevantPeriod([later, open], NOW)).toBe(open)
  })

  it('treats both ends as open', () => {
    const startsNow = period('starts', '2025-09-10T00:00:00Z', '2025-09-20T00:00:00Z')
    const endsNow = period('ends', '2025-09-01T00:00:00Z', '2025-09-10T00:00:00Z')

    expect(selectRelevantPeriod([startsNow], NOW)).toBe(startsNow)
    expect(selectRelevantPeriod([endsNow], NOW)).toBe(endsNow)
  })

  it('prefers the open period that closes first', () => {
    const long = period('long', '2025-09-01T00:00:00Z', '2025-12-01T00:00:00Z')
    const short = period('short', '2025-09-05T00:00:00Z', '2025-09-12T00:00:00Z')

    expect(selectRelevantPeriod([long, short], NOW)).toBe(short)
  })

  it('falls back to the next period to open', () => {
    const past = period('past', '2025-01-01T00:00:00Z', '2025-01-15T00:00:00Z')
    const far = period('far', '2026-02-01T00:00:00Z', '2026-02-15T00:00:00Z')
    const next = period('next', '2025-10-01T00:00:00Z', '2025-10-15T00:00:00Z')

    expect(selectRelevantPeriod([past, far, next], NOW)).toBe(next)
  })

  it('returns null when every period has ended', () => {
    expect(selectRelevantPeriod([period('past', '2025-01-01T00:00:00Z', '2025-01-15T00:00:00Z')], NOW)).toBeNull()
    expect(selectRelevantPeriod([], NOW)).toBeNull()
  })
})
