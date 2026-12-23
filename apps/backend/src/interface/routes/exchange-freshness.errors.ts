import type { EnrollmentFreshnessFailure } from '@/application/use-cases/exchange/enrollment-freshness'
import { HttpError } from '@/interface/errors/errors'

/** Turns a failed Sigarra enrollment freshness check into the matching HTTP error. */
export function toFreshnessHttpError(failure: EnrollmentFreshnessFailure): HttpError {
  switch (failure.kind) {
    case 'exchange-enrollment-stale':
      return new HttpError(
        'exchange-enrollment-stale',
        "A participant's Sigarra schedule changed; refresh and try again",
        409,
      )
    case 'schedule-classes-not-found':
      return new HttpError(
        'schedule-classes-not-found',
        'Sigarra returned classes that are not in the local catalog. Sync the catalog and retry.',
        409,
      )
    case 'sigarra-unavailable':
      return new HttpError(
        'sigarra-unavailable',
        'Could not confirm your current Sigarra schedule; try again later',
        503,
      )
  }
}
