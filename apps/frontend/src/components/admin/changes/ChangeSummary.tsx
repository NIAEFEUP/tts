import { ArrowRight } from 'lucide-react'
import type { AdminChange } from '../../../api/services/adminService'
import { Badge } from '../../ui/new/badge'
import { ROLE_BADGE_VARIANTS, ROLE_LABELS } from '../users/userRoles'

type RoleChange = Extract<AdminChange, { kind: 'ROLE' }>
type CourseScopeChange = Extract<AdminChange, { kind: 'COURSE_SCOPE' }>
type OccurrenceScopeChange = Extract<AdminChange, { kind: 'OCCURRENCE_SCOPE' }>
type CourseLabel = NonNullable<CourseScopeChange['course']>

export type ChangeSummaryEntry =
  | Pick<RoleChange, 'kind' | 'fromRole' | 'toRole'>
  | (Pick<CourseScopeChange, 'kind' | 'action' | 'courseId'> & { course?: CourseLabel | null })
  | Pick<OccurrenceScopeChange, 'kind' | 'action' | 'occurrenceId' | 'occurrenceYear'>

const SCOPE_ACTION_LABELS = {
  GRANT: 'Concedeu',
  REVOKE: 'Revogou',
} as const

const SCOPE_ACTION_BADGE_VARIANTS = {
  GRANT: 'success',
  REVOKE: 'error',
} as const

type Props = {
  change: ChangeSummaryEntry
}

/** Shared visual summary of a role or scope audit entry. */
export const ChangeSummary = ({ change }: Props) => {
  if (change.kind === 'ROLE') {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
        <Badge size="xs" variant={ROLE_BADGE_VARIANTS[change.fromRole]}>
          {ROLE_LABELS[change.fromRole]}
        </Badge>
        <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-foreground-secondary" />
        <span className="sr-only">para</span>
        <Badge size="xs" variant={ROLE_BADGE_VARIANTS[change.toRole]}>
          {ROLE_LABELS[change.toRole]}
        </Badge>
      </div>
    )
  }

  if (change.kind === 'COURSE_SCOPE') {
    const { course } = change
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
        <Badge size="xs" variant={SCOPE_ACTION_BADGE_VARIANTS[change.action]}>
          {SCOPE_ACTION_LABELS[change.action]}
        </Badge>
        {course ? (
          <span className="min-w-0">
            <span className="text-foreground-secondary">escopo em </span>
            <span className="font-medium">{course.acronym}</span>
            <span className="text-foreground-secondary"> — {course.name}</span>
          </span>
        ) : (
          <span>
            Curso <span className="tabular-nums">{change.courseId}</span>
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
      <Badge size="xs" variant={SCOPE_ACTION_BADGE_VARIANTS[change.action]}>
        {SCOPE_ACTION_LABELS[change.action]}
      </Badge>
      <span className="min-w-0">
        <span className="text-foreground-secondary">escopo em </span>
        UC <span className="tabular-nums">{change.occurrenceId}</span>
        <span className="text-foreground-secondary">
          {' · '}
          <span className="tabular-nums">{change.occurrenceYear}</span>
        </span>
      </span>
    </div>
  )
}
