import { describe, expect, it } from 'bun:test'
import { unstable_serialize } from 'swr/infinite'

import { invalidateExchangeLists } from '../src/hooks/exchangeCache'

const infiniteKey = (key: readonly unknown[]) => unstable_serialize(() => key)

describe('invalidateExchangeLists', () => {
  it('revalidates every infinite exchange list and ignores other cached keys', async () => {
    const exchangeKeys = [
      infiniteKey(['v1/users/me/exchanges', 'sent', 0]),
      infiniteKey(['v1/users/me/exchanges', 'received', 0]),
      infiniteKey(['v1/exchanges', 'MARKETPLACE', 1, 10, [1], []]),
      infiniteKey(['v1/exchanges', 'MARKETPLACE', 2, 10, [], [['UC', ['A']]]]),
    ]
    const otherKeys = [infiniteKey(['v1/courses', 'all', 0]), 'v1/config']
    const cache = new Map([...exchangeKeys, ...otherKeys].map((key) => [key, {}]))
    const mutated: string[] = []

    await invalidateExchangeLists(cache, async (key) => {
      mutated.push(key)
    })

    expect(mutated.sort()).toEqual([...exchangeKeys].sort())
  })
})
