/**
 * Runs `fn` over `items` with at most `limit` in flight, preserving the result
 * order. A rejected task stops new work; already-running tasks settle before
 * the whole call rejects, so a retry cannot overlap them.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = []
  const requested = Number.isFinite(limit) ? Math.floor(limit) : 1
  const bounded = Math.max(1, Math.min(requested, items.length))
  let next = 0
  let stopped = false

  const workers = Array.from({ length: bounded }, async () => {
    while (!stopped) {
      const index = next++
      if (index >= items.length) return

      try {
        results[index] = await fn(items[index]!)
      } catch (error) {
        stopped = true
        throw error
      }
    }
  })

  const settled = await Promise.allSettled(workers)
  const failure = settled.find((result) => result.status === 'rejected')
  if (failure?.status === 'rejected') throw failure.reason

  return results
}
