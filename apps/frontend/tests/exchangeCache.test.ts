import { describe, expect, it } from 'bun:test'
import { unstable_serialize } from 'swr/infinite'

import { invalidateExchangeLists } from '../src/hooks/exchangeCache'

const infiniteKey = (key: readonly unknown[]) => unstable_serialize(() => key)
const pageKey = (key: readonly unknown[]) => infiniteKey(key).slice('$inf$'.length)

describe('invalidateExchangeLists', () => {
  it('revalidates every infinite exchange list and clears all its cached pages', async () => {
    const exchangeKeys = [
      infiniteKey(['v1/users/me/exchanges', 'sent', 0]),
      infiniteKey(['v1/users/me/exchanges', 'received', 0]),
      infiniteKey(['v1/exchanges', 'MARKETPLACE', 1, 10, [1], []]),
      infiniteKey(['v1/exchanges', 'MARKETPLACE', 2, 10, [], [['UC', ['A']]]]),
    ]
    const exchangePageKeys = [
      pageKey(['v1/users/me/exchanges', 'sent', 0]),
      pageKey(['v1/users/me/exchanges', 'received', 1]),
      pageKey(['v1/exchanges', 'MARKETPLACE', 1, 10, [], []]),
    ]
    const otherKeys = [
      infiniteKey(['v1/courses', 'all', 0]),
      'v1/config',
      pageKey(['v1/exchanges', 'reverse', { occurrenceId: 1 }]),
    ]
    const cache = new Map([...exchangeKeys, ...exchangePageKeys, ...otherKeys].map((key) => [key, {}]))
    const mutated: string[] = []

    await invalidateExchangeLists(cache, async (key) => {
      mutated.push(key)
    })

    expect(mutated.sort()).toEqual([...exchangeKeys].sort())
    for (const key of exchangePageKeys) expect(cache.has(key)).toBe(false)
    for (const key of otherKeys) expect(cache.has(key)).toBe(true)
  })
})
