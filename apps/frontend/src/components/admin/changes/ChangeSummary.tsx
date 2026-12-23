import { ArrowRight } from 'lucide-react'
import type { AdminChange } from '../../../api/services/adminService'
import { Badge } from '../../ui/new/badge'
import { ROLE_BADGE_TEXT_CLASSES, ROLE_BADGE_VARIANTS, ROLE_LABELS } from '../users/userRoles'

type RoleChange = Extract<AdminChange, { kind: 'ROLE' }>
type CourseScopeChange = Extract<AdminChange, { kind: 'COURSE_SCOPE' }>
type OccurrenceScopeChange = Extract<AdminChange, { kind: 'OCCURRENCE_SCOPE' }>
type CourseLabel = NonNullable<CourseScopeChange['course']>
type OccurrenceLabel = NonNullable<OccurrenceScopeChange['occurrence']>

export type ChangeSummaryEntry =
  | Pick<RoleChange, 'kind' | 'fromRole' | 'toRole'>
  | (Pick<CourseScopeChange, 'kind' | 'action' | 'courseId'> & { course?: CourseLabel | null })
  | (Pick<OccurrenceScopeChange, 'kind' | 'action' | 'occurrenceId' | 'occurrenceYear'> & {
      occurrence?: OccurrenceLabel | null
    })

const SCOPE_ACTION_LABELS = {
  GRANT: 'Concedeu',
  REVOKE: 'Revogou',
} as const

const SCOPE_ACTION_BADGE_CLASSES = {
  GRANT: 'mr-1.5 align-middle text-xs text-success-strong',
  REVOKE: 'mr-1.5 align-middle text-xs text-error-strong',
} as const

type Props = {
  change: ChangeSummaryEntry
}

/** Shared visual summary of a role or scope audit entry. */
export const ChangeSummary = ({ change }: Props) => {
  if (change.kind === 'ROLE') {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
        <Badge
          size="xs"
          variant={ROLE_BADGE_VARIANTS[change.fromRole]}
          className={ROLE_BADGE_TEXT_CLASSES[change.fromRole]}
        >
          {ROLE_LABELS[change.fromRole]}
        </Badge>
        <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-muted-foreground" />
        <span className="sr-only">para</span>
        <Badge
          size="xs"
          variant={ROLE_BADGE_VARIANTS[change.toRole]}
          className={ROLE_BADGE_TEXT_CLASSES[change.toRole]}
        >
          {ROLE_LABELS[change.toRole]}
        </Badge>
      </div>
    )
  }

  if (change.kind === 'COURSE_SCOPE') {
    const { course } = change
    return (
      <div className="min-w-0 text-xs leading-5">
        <Badge
          size="xs"
          variant={change.action === 'GRANT' ? 'success' : 'error'}
          className={SCOPE_ACTION_BADGE_CLASSES[change.action]}
        >
          {SCOPE_ACTION_LABELS[change.action]}
        </Badge>{' '}
        {course ? (
          <span className="min-w-0">
            <span className="text-muted-foreground">escopo em </span>
            <span className="font-medium">{course.acronym}</span>
            <span className="text-muted-foreground"> — {course.name}</span>
          </span>
        ) : (
          <span>
            escopo em Curso <span className="tabular-nums">{change.courseId}</span>
          </span>
        )}
      </div>
    )
  }

  const { occurrence } = change
  return (
    <div className="min-w-0 text-xs leading-5">
      <Badge
        size="xs"
        variant={change.action === 'GRANT' ? 'success' : 'error'}
        className={SCOPE_ACTION_BADGE_CLASSES[change.action]}
      >
        {SCOPE_ACTION_LABELS[change.action]}
      </Badge>{' '}
      {occurrence ? (
        <span className="min-w-0">
          <span className="text-muted-foreground">escopo em </span>
          <span className="font-medium">{occurrence.acronym}</span>
          <span className="text-muted-foreground"> — {occurrence.name}</span>
          <span className="text-muted-foreground">
            {' · '}
            <span className="tabular-nums">{change.occurrenceYear}</span>
          </span>
        </span>
      ) : (
        <span>
          escopo em UC <span className="tabular-nums">{change.occurrenceId}</span>
          <span className="text-muted-foreground">
            {' · '}
            <span className="tabular-nums">{change.occurrenceYear}</span>
          </span>
        </span>
      )}
    </div>
  )
}
