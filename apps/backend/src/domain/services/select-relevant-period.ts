type PeriodLike = { startsAt: Date; endsAt: Date }

/**
 * The exchange period a request card should show: the one open at `now`
 * (start and end inclusive), else the next one to open, else `null`. When
 * several are open, the one that closes first wins.
 * Pure: no I/O, no clock, no mutation.
 */
export function selectRelevantPeriod<T extends PeriodLike>(periods: readonly T[], now: number): T | null {
  const open = periods
    .filter((period) => period.startsAt.getTime() <= now && period.endsAt.getTime() >= now)
    .sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime())
  if (open.length > 0) return open[0]

  const upcoming = periods
    .filter((period) => period.startsAt.getTime() > now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  return upcoming[0] ?? null
}
