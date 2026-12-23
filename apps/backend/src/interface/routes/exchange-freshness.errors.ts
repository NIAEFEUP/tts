import type { EnrollmentFreshnessFailure } from '@/application/use-cases/exchange/enrollment-freshness'
import { HttpError } from '@/interface/errors/errors'

/** Turns a failed Sigarra enrollment freshness check into the matching HTTP error. */
export function toFreshnessHttpError(failure: EnrollmentFreshnessFailure): HttpError {
  switch (failure.kind) {
    case 'exchange-enrollment-stale':
      return new HttpError(
        'exchange-enrollment-stale',
        'Your Sigarra schedule changed; refresh your schedule and try again',
        409,
      )
    case 'schedule-classes-not-found': {
      const classes = failure.missing.map(({ className, occurrenceId }) => `${className} (${occurrenceId})`).join(', ')
      return new HttpError(
        'schedule-classes-not-found',
        `Sigarra returned classes that are not in the local catalog: ${classes}. Sync the catalog and retry.`,
        409,
      )
    }
    case 'sigarra-unavailable':
      return new HttpError(
        'sigarra-unavailable',
        'Could not confirm your current Sigarra schedule; try again later',
        503,
      )
  }
}
