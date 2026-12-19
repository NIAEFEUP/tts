import { describe, expect, it } from 'bun:test'

import { UNAUTHORIZED_BODY } from '../support/catalog-test-utils'
import {
  CLASSMATE,
  STUDENT_PHOTO,
  createFakeStudentPhotoSource,
  createStudentsApp,
  studentNotFoundBody,
} from '../support/student-test-utils'

describe('student photo route', () => {
  it('proxies a signed-in student photo with image headers', async () => {
    const { source, requests } = createFakeStudentPhotoSource()
    const { get } = createStudentsApp({ photos: source })

    const { status, contentType, headers, location, body, bytes } = await get(`/v1/students/${CLASSMATE.id}/photo`)

    expect(status).toBe(200)
    expect(contentType).toBe('image/jpeg')
    expect(headers.get('cache-control')).toBe('private, max-age=3600')
    expect(location).toBeNull()
    expect(body).toBeNull()
    expect(bytes && Array.from(bytes)).toEqual(Array.from(STUDENT_PHOTO.bytes))
    expect(requests).toEqual([CLASSMATE.id])
  })

  it('normalises the up-prefixed nmec before fetching the photo', async () => {
    const { source, requests } = createFakeStudentPhotoSource()
    const { get } = createStudentsApp({ photos: source })

    const { status } = await get(`/v1/students/up${CLASSMATE.id}/photo`)

    expect(status).toBe(200)
    expect(requests).toEqual([CLASSMATE.id])
  })

  it('regression #1052: proxies a photo for an NMEC without a User row', async () => {
    // https://github.com/NIAEFEUP/tts/issues/1052 — legacy participants never logged in.
    const { source, requests } = createFakeStudentPhotoSource()
    const { get } = createStudentsApp({ photos: source })

    const { status, contentType, bytes } = await get('/v1/students/202099999/photo')

    expect(status).toBe(200)
    expect(contentType).toBe('image/jpeg')
    expect(bytes && Array.from(bytes)).toEqual(Array.from(STUDENT_PHOTO.bytes))
    expect(requests).toEqual(['202099999'])
  })

  it('answers 404 student-not-found when Sigarra has no photo', async () => {
    const { source } = createFakeStudentPhotoSource({ result: { kind: 'not-found' } })
    const { get } = createStudentsApp({ photos: source })

    const { status, body } = await get(`/v1/students/${CLASSMATE.id}/photo`)

    expect(status).toBe(404)
    expect(body).toEqual(studentNotFoundBody(CLASSMATE.id))
  })

  it('answers 502 when the photo source is unavailable', async () => {
    const { source } = createFakeStudentPhotoSource({ result: { kind: 'unavailable' } })
    const { get } = createStudentsApp({ photos: source })

    const { status, body } = await get(`/v1/students/${CLASSMATE.id}/photo`)

    expect(status).toBe(502)
    expect(body).toEqual({ error: 'Something went wrong', code: 'student-photo-unavailable' })
  })

  it('rejects an anonymous caller with a 401', async () => {
    const { source, requests } = createFakeStudentPhotoSource()
    const { get } = createStudentsApp({ photos: source })

    const { status, body } = await get(`/v1/students/${CLASSMATE.id}/photo`, { cookie: null })

    expect(status).toBe(401)
    expect(body).toEqual(UNAUTHORIZED_BODY)
    expect(requests).toEqual([])
  })

  it('rejects an unrecognised session cookie with a 401', async () => {
    const { get } = createStudentsApp()

    const { status, body } = await get(`/v1/students/${CLASSMATE.id}/photo`, { cookie: 'session=forged' })

    expect(status).toBe(401)
    expect(body).toEqual(UNAUTHORIZED_BODY)
  })
})
