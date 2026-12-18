import { studentPhotoUrl } from '@/core/utils/student-photo-url'
import type { StudentPhotoResult, StudentPhotoSource } from '@/domain/ports/student-photo.source'
import { createSigarraSession } from './sigarra-session'

type Fetch = typeof fetch

/** Legacy always served the photo bytes as JPEG; Sigarra's own header says PNG for JPEG data. */
const STUDENT_PHOTO_CONTENT_TYPE = 'image/jpeg'

export function createSigarraStudentPhotoSource({
  username,
  password,
  fetchImpl = fetch,
  log = console,
}: {
  username: string
  password: string
  fetchImpl?: Fetch
  log?: Pick<Console, 'error'>
}): StudentPhotoSource {
  const session = createSigarraSession({ username, password, fetchImpl })

  return {
    async fetchPhoto(nmec): Promise<StudentPhotoResult> {
      try {
        const response = await session.get(new URL(studentPhotoUrl(nmec)), { accept: 'image/*' })
        if (response.status === 404) return { kind: 'not-found' }
        if (response.status !== 200) {
          log.error(`Sigarra student photo for ${nmec} returned ${response.status}`)
          return { kind: 'unavailable' }
        }

        const upstreamType = (response.headers.get('content-type') ?? '').trim().toLowerCase()
        if (!upstreamType.startsWith('image/')) {
          log.error(`Sigarra student photo for ${nmec} is not an image (${upstreamType || 'no content-type'})`)
          return { kind: 'unavailable' }
        }

        const body = await response.arrayBuffer()
        if (body.byteLength === 0) {
          log.error(`Sigarra student photo for ${nmec} returned an empty body`)
          return { kind: 'unavailable' }
        }

        return { kind: 'ok', photo: { bytes: new Uint8Array(body), contentType: STUDENT_PHOTO_CONTENT_TYPE } }
      } catch (error) {
        log.error(`Sigarra student photo for ${nmec} failed:`, error)
        return { kind: 'unavailable' }
      }
    },
  }
}
