import { unstable_serialize } from 'swr/infinite'

// `useSWRInfinite` stores its cache under a `$inf$`-prefixed aggregate key.
// `globalMutate(predicate)` skips those keys, so build the prefixes with
// `unstable_serialize` and mutate the matching aggregate keys directly.
const EXCHANGE_LIST_PREFIXES = ['v1/users/me/exchanges', 'v1/exchanges'].map((firstKey) =>
  unstable_serialize(() => [firstKey]),
)

type CacheLike = {
  keys: () => IterableIterator<string>
}

type MutateKey = (key: string) => Promise<unknown>

/** Revalidates every cached exchange list, across roles and marketplace filters. */
export const invalidateExchangeLists = async (cache: CacheLike, mutate: MutateKey): Promise<void> => {
  const keys = Array.from(cache.keys()).filter((key) => EXCHANGE_LIST_PREFIXES.some((prefix) => key.startsWith(prefix)))
  await Promise.all(keys.map((key) => mutate(key)))
}
