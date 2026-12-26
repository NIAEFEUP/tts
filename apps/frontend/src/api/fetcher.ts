/**
 * SWR fetcher for plain `fetch` endpoints.
 *
 * `fetch` only rejects on network failures, so a non-2xx response is turned
 * into a thrown `Error` here. That way SWR sets `error` instead of treating a
 * failed request as an empty, still-loading result.
 */
export const fetchJson = async (url: string) => {
  const res = await fetch(url, {
    credentials: 'include',
  })

  if (!res.ok) {
    // The body often explains what went wrong, but it can fail as well
    const body = await res.text().catch(() => '')
    throw new Error(`Request failed: ${res.status} ${res.statusText}${body ? ` - ${body}` : ''}`)
  }

  return res.json()
}
