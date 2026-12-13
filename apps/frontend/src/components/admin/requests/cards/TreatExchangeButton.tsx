import useStudentCourseMetadata from '../../../../hooks/admin/useStudentCourseMetadata'
import { Button } from '../../../ui/new/button'

type CourseInfo = {
  id: number
  acronym: string
}

type Props = {
  nmec: string
  variant?: 'icon' | 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link'
  courseId: Array<number>
  courseInfo?: Array<CourseInfo>
}

export const TreatExchangeButton = ({ nmec, courseId, courseInfo }: Props) => {
  const uniqueCourseIds = Array.from(new Set(courseId))

  const { studentCourseMetadata } = useStudentCourseMetadata(nmec, uniqueCourseIds)

  // One entry per unique course id — the map keys are the course ids.
  const uniqueMetadata = studentCourseMetadata ? Array.from(studentCourseMetadata.values()) : []

  const coursesWithMetadata = new Set(uniqueMetadata.map((m) => m.courseId))
  const coursesWithoutMetadata = uniqueCourseIds.filter((id) => !coursesWithMetadata.has(id))

  const getCourseAcronym = (courseId: number) => {
    return courseInfo?.find((c) => c.id === courseId)?.acronym || null
  }

  const showCourseLabel = uniqueCourseIds.length > 1

  return (
    <>
      {uniqueMetadata.map((metadata) => {
        const acronym = getCourseAcronym(metadata.courseId)
        return (
          <a
            href={`https://sigarra.up.pt/feup/pt/it_adm.adm_selecciona_turmas_livre?pv_estudante_id=${metadata.festId}&pv_curso_id=${metadata.courseId}`}
            key={`${metadata.festId}-${metadata.courseId}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="outline">{showCourseLabel && acronym ? `Tratar (${acronym})` : 'Tratar'}</Button>
          </a>
        )
      })}
      {coursesWithoutMetadata.map((course_id) => {
        const acronym = getCourseAcronym(course_id)
        return (
          <a
            href={`https://sigarra.up.pt/feup/pt/it_adm.adm_t_livre_escolhe_aluno?pv_curso_id=${course_id}`}
            key={`no-metadata-${course_id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="outline">{showCourseLabel && acronym ? `Tratar (${acronym})` : 'Tratar'}</Button>
          </a>
        )
      })}
    </>
  )
}
