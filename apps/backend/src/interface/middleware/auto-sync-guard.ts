/**
 * Whether a schedule/eligibility read may run the first-visit enrollment
 * backfill, which writes rows.
 *
 * Script-issued API reads from the exchange client send `Sec-Fetch-Site:
 * same-origin` with a non-document mode/destination and are allowed. Browser
 * top-level navigations — including cross-site links that carry the
 * SameSite=Lax session cookie — are observational only: a navigation to the API
 * URL must not import a timetable. Missing Fetch Metadata headers (non-browser
 * clients, tests) stay allowed.
 */
export function allowsAutoSync(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site')
  const mode = request.headers.get('sec-fetch-mode')
  const destination = request.headers.get('sec-fetch-dest')

  if (site === 'cross-site') return false
  if (mode === 'navigate' || destination === 'document') return false
  return true
}
