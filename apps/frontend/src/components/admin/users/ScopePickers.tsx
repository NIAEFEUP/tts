import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { Major } from '../../../@types'
import type { CatalogCourseOccurrence } from '../../../api/services/adminService'
import { cn } from '../../../lib/utils'
import { Button } from '../../ui/new/button'
import { Menu } from '../../ui/new/menu'

const occurrenceKey = (occurrence: { id: number; year: number }) => `${occurrence.id}:${occurrence.year}`

type CourseMenuProps = {
  courses: Major[]
  selectedCourseId?: number | null
  scopedCourseIds?: Set<number>
  loading: boolean
  error: Error | null
  onRetry: () => void
  onSelect: (course: Major) => void
  placeholder: string
  disabled?: boolean
}

/** Searchable course dropdown built on the shared Menu primitive. */
export const CourseMenu = ({
  courses,
  selectedCourseId = null,
  scopedCourseIds,
  loading,
  error,
  onRetry,
  onSelect,
  placeholder,
  disabled,
}: CourseMenuProps) => {
  const [search, setSearch] = useState('')

  const term = search.trim().toLowerCase()
  const filteredCourses = term
    ? courses.filter(
        (course) => course.acronym.toLowerCase().includes(term) || course.name.toLowerCase().includes(term),
      )
    : courses

  return (
    <Menu
      onOpenChange={(open) => {
        if (!open) setSearch('')
      }}
    >
      <Menu.Trigger asChild disabled={disabled}>
        <Button variant="outline" size="md" className="w-full justify-between font-normal" role="combobox">
          <span className="truncate">{placeholder}</span>
          <ChevronDown size={16} className="shrink-0 text-muted-foreground" />
        </Button>
      </Menu.Trigger>
      <Menu.Items
        className="flex w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0"
        onWheel={(event) => event.stopPropagation()}
      >
        <Menu.SearchInput
          autoFocus
          placeholder="Pesquisar curso…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          isLoading={loading}
        />
        <div className="overflow-y-auto overscroll-contain p-1">
          {error ? (
            <Menu.Empty className="flex flex-col items-center gap-2 py-4 text-sm">
              <span>Erro ao carregar os cursos.</span>
              <Button variant="outline" size="sm" onClick={onRetry}>
                Tentar novamente
              </Button>
            </Menu.Empty>
          ) : loading ? (
            <Menu.Empty className="py-4 text-sm">A carregar cursos…</Menu.Empty>
          ) : filteredCourses.length === 0 ? (
            <Menu.Empty className="py-4 text-sm">Nenhum curso encontrado.</Menu.Empty>
          ) : (
            filteredCourses.map((course) => {
              const alreadyScoped = scopedCourseIds?.has(course.id) ?? false
              const selected = selectedCourseId === course.id
              return (
                <Menu.Item
                  key={course.id}
                  disabled={alreadyScoped}
                  onSelect={() => onSelect(course)}
                  className="text-sm"
                >
                  <span className="truncate">
                    <span className="font-medium">{course.acronym}</span> — {course.name}
                  </span>
                  {(alreadyScoped || selected) && (
                    <Check className={cn('ml-auto size-4 shrink-0', alreadyScoped && 'text-success')} />
                  )}
                </Menu.Item>
              )
            })
          )}
        </div>
      </Menu.Items>
    </Menu>
  )
}

type OccurrenceMenuProps = {
  occurrences: CatalogCourseOccurrence[]
  scopedKeys: Set<string>
  loading: boolean
  error: Error | null
  onRetry: () => void
  onSelect: (occurrence: CatalogCourseOccurrence) => void
  placeholder: string
  disabled?: boolean
}

/** Searchable occurrence dropdown for the selected course. */
export const OccurrenceMenu = ({
  occurrences,
  scopedKeys,
  loading,
  error,
  onRetry,
  onSelect,
  placeholder,
  disabled,
}: OccurrenceMenuProps) => {
  const [search, setSearch] = useState('')

  const term = search.trim().toLowerCase()
  const filteredOccurrences = term
    ? occurrences.filter((occurrence) => {
        const label = `${occurrence.acronym} ${occurrence.name} ${occurrence.year} ${occurrence.semester}º semestre`
        return label.toLowerCase().includes(term)
      })
    : occurrences

  return (
    <Menu
      onOpenChange={(open) => {
        if (!open) setSearch('')
      }}
    >
      <Menu.Trigger asChild disabled={disabled}>
        <Button variant="outline" size="md" className="w-full justify-between font-normal" role="combobox">
          <span className="truncate">{placeholder}</span>
          <ChevronDown size={16} className="shrink-0 text-muted-foreground" />
        </Button>
      </Menu.Trigger>
      <Menu.Items
        className="flex w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0"
        onWheel={(event) => event.stopPropagation()}
      >
        <Menu.SearchInput
          autoFocus
          placeholder="Pesquisar unidade curricular…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          isLoading={loading}
        />
        <div className="overflow-y-auto overscroll-contain p-1">
          {error ? (
            <Menu.Empty className="flex flex-col items-center gap-2 py-4 text-sm">
              <span>Erro ao carregar as unidades curriculares.</span>
              <Button variant="outline" size="sm" onClick={onRetry}>
                Tentar novamente
              </Button>
            </Menu.Empty>
          ) : loading ? (
            <Menu.Empty className="py-4 text-sm">A carregar unidades curriculares…</Menu.Empty>
          ) : filteredOccurrences.length === 0 ? (
            <Menu.Empty className="py-4 text-sm">Nenhuma unidade curricular encontrada.</Menu.Empty>
          ) : (
            filteredOccurrences.map((occurrence) => {
              const key = occurrenceKey(occurrence)
              const alreadyScoped = scopedKeys.has(key)
              return (
                <Menu.Item
                  key={key}
                  disabled={alreadyScoped}
                  onSelect={() => onSelect(occurrence)}
                  className="items-start text-sm"
                >
                  <span className="min-w-0">
                    <span className="block truncate">
                      <span className="font-medium">{occurrence.acronym}</span> — {occurrence.name}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {occurrence.year} · {occurrence.semester}º semestre
                    </span>
                  </span>
                  {alreadyScoped && <Check className="ml-auto mt-0.5 size-4 shrink-0 text-success" />}
                </Menu.Item>
              )
            })
          )}
        </div>
      </Menu.Items>
    </Menu>
  )
}
