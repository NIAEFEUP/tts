import { describe, expect, it } from 'bun:test'

import { createGetStudentPhoto } from '@/application/use-cases/students/get-student-photo'
import type { StudentPhotoResult, StudentPhotoSource } from '@/domain/ports/student-photo.source'

const photo = { bytes: new Uint8Array([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' }

describe('get student photo use case', () => {
  it('normalizes the nmec and returns the source result', async () => {
    const requested: string[] = []
    const photos: StudentPhotoSource = {
      fetchPhoto: async (nmec) => {
        requested.push(nmec)
        return { kind: 'ok', photo }
      },
    }
    const getStudentPhoto = createGetStudentPhoto({ photos })

    expect(await getStudentPhoto('up202012345')).toEqual({ kind: 'ok', photo })
    expect(requested).toEqual(['202012345'])
  })

  it('forwards not-found and unavailable results unchanged', async () => {
    for (const result of [{ kind: 'not-found' }, { kind: 'unavailable' }] as const) {
      const getStudentPhoto = createGetStudentPhoto({
        photos: { fetchPhoto: async (): Promise<StudentPhotoResult> => result },
      })

      expect(await getStudentPhoto('202012345')).toEqual(result)
    }
  })
})
