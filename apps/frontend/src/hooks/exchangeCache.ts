import { unstable_serialize } from 'swr/infinite'

// `useSWRInfinite` stores its cache under a `$inf$`-prefixed aggregate key.
// `globalMutate(predicate)` skips those keys, so build the prefixes with
// `unstable_serialize` and mutate the matching aggregate keys directly.
const INFINITE_PREFIX = unstable_serialize(() => [])
const serializeKey = (key: readonly unknown[]) => unstable_serialize(() => key).slice(INFINITE_PREFIX.length)

const LIST_PREFIXES = ['v1/users/me/exchanges', 'v1/exchanges'].map((firstKey) => unstable_serialize(() => [firstKey]))
// Mutating the aggregate key alone only refetches the first page. Drop the page
// caches too so the infinite hook fetches every loaded page again.
const PAGE_PREFIXES = [
  serializeKey(['v1/users/me/exchanges', 'sent']),
  serializeKey(['v1/users/me/exchanges', 'received']),
  serializeKey(['v1/exchanges', 'MARKETPLACE']),
]

type CacheLike = {
  keys: () => IterableIterator<string>
  delete: (key: string) => void
}

type MutateKey = (key: string) => Promise<unknown>

/** Revalidates every cached exchange list, across roles and marketplace filters. */
export const invalidateExchangeLists = async (cache: CacheLike, mutate: MutateKey): Promise<void> => {
  const cachedKeys = Array.from(cache.keys())
  for (const key of cachedKeys) {
    if (PAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) cache.delete(key)
  }
  const aggregateKeys = cachedKeys.filter((key) => LIST_PREFIXES.some((prefix) => key.startsWith(prefix)))
  await Promise.all(aggregateKeys.map((key) => mutate(key)))
}
