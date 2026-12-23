import type {
  StudentCourseEnrollment,
  StudentCourseMetadataFetchResult,
  StudentCourseMetadataSource,
} from '@/domain/ports/student-course-metadata.source'
import { createSigarraSession } from './sigarra-session'

type Fetch = typeof fetch

export const SIGARRA_STUDENT_PROFILE_ENDPOINT = 'https://sigarra.up.pt/feup/pt/mob_fest_geral.perfil'

function parseFestId(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

/**
 * Reads the `cursos` array from a Sigarra profile payload. Every entry must
 * carry a usable `fest_id`, `inst_sigla` and `cur_nome`: a malformed entry is
 * out of contract and rejects the whole payload so a partial list cannot
 * delete the cache rows of the missing course.
 */
export function parseStudentProfileCourses(body: unknown): StudentCourseEnrollment[] {
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { cursos?: unknown }).cursos)) {
    throw new Error('Sigarra profile response has no cursos array')
  }

  return (body as { cursos: unknown[] }).cursos.map((raw) => {
    if (typeof raw !== 'object' || raw === null) {
      throw new Error('Sigarra profile course is not an object')
    }

    const {
      fest_id: rawFestId,
      inst_sigla: faculty,
      cur_nome: courseName,
    } = raw as {
      fest_id?: unknown
      inst_sigla?: unknown
      cur_nome?: unknown
    }

    const festId = parseFestId(rawFestId)
    if (festId === null) {
      throw new Error('Sigarra profile course has no positive integer fest_id')
    }
    if (typeof faculty !== 'string' || faculty.trim() === '') {
      throw new Error('Sigarra profile course has no faculty acronym')
    }
    if (typeof courseName !== 'string' || courseName.trim() === '') {
      throw new Error('Sigarra profile course has no course name')
    }

    return { festId, faculty: faculty.trim(), courseName: courseName.trim() }
  })
}

export function createSigarraStudentCourseMetadataSource({
  username,
  password,
  fetchImpl = fetch,
  log = console,
}: {
  username: string
  password: string
  fetchImpl?: Fetch
  log?: Pick<Console, 'error'>
}): StudentCourseMetadataSource {
  const session = createSigarraSession({ username, password, fetchImpl })

  return {
    async fetchCourses(nmec): Promise<StudentCourseMetadataFetchResult> {
      try {
        const url = new URL(SIGARRA_STUDENT_PROFILE_ENDPOINT)
        url.searchParams.set('pv_codigo', nmec)

        const response = await session.get(url)
        if (response.status !== 200) {
          log.error(`Sigarra student profile for ${nmec} returned ${response.status}`)
          return { kind: 'unavailable' }
        }

        return { kind: 'ok', courses: parseStudentProfileCourses(await response.json()) }
      } catch (error) {
        log.error(`Sigarra student profile for ${nmec} failed:`, error)
        return { kind: 'unavailable' }
      }
    },
  }
}
