import { normalizeNmec } from '@/core/auth/nmec'
import type { StudentPhotoResult, StudentPhotoSource } from '@/domain/ports/student-photo.source'

export function createGetStudentPhoto(deps: { photos: StudentPhotoSource }) {
  /** A student's photo, accepting both `202012345` and `up202012345` forms. */
  return async function getStudentPhoto(nmec: string): Promise<StudentPhotoResult> {
    return deps.photos.fetchPhoto(normalizeNmec(nmec))
  }
}
