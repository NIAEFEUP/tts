/**
 * Sigarra's mobile endpoints take `YYYYMMDD` dates in UTC and answer one week
 * per request. Both the student schedule sync and the catalog class sync need
 * the same date math, so it lives here.
 */

export const utcDate = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day))

export const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 24 * 60 * 60 * 1000)

export function formatSigarraDate(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${date.getUTCFullYear()}${month}${day}`
}

/** The seven-day window starting on `start`, in the format Sigarra expects. */
export function sigarraWeek(start: Date): { start: string; end: string } {
  return { start: formatSigarraDate(start), end: formatSigarraDate(addDays(start, 6)) }
}
