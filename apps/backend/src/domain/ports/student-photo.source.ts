// Read-side port for a student's photo. Routes depend on this interface; the
// Sigarra implementation lives in `infrastructure/external/`.

export type StudentPhoto = {
  bytes: Uint8Array
  contentType: string
}

/** `unavailable` covers upstream errors, timeouts and missing credentials. */
export type StudentPhotoResult = { kind: 'ok'; photo: StudentPhoto } | { kind: 'not-found' } | { kind: 'unavailable' }

export type StudentPhotoSource = {
  /** Fetches the photo for a normalized (bare-digits) NMEC. */
  fetchPhoto(nmec: string): Promise<StudentPhotoResult>
}
