import { describe, expect, it } from 'bun:test'

import { createSyncStudentCourseMetadata } from '@/application/use-cases/students/sync-student-course-metadata'
import type { Course } from '@/domain/ports/course.repository'
import type { StudentCourseMetadataWrite } from '@/domain/ports/student-course-metadata.repository'
import type { StudentCourseMetadataFetchResult } from '@/domain/ports/student-course-metadata.source'

const COURSES: Course[] = [
  {
    id: 22841,
    acronym: 'L.EIC',
    name: 'Licenciatura em Engenharia Informática e Computação',
    courseType: 'L',
    year: 2026,
    url: 'https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_curso_id=22841',
    faculties: ['FEUP'],
  },
  {
    id: 22840,
    acronym: 'L.EIC',
    name: 'Licenciatura em Engenharia Informática e Computação',
    courseType: 'L',
    year: 2025,
    url: 'https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_curso_id=22840',
    faculties: ['FEUP'],
  },
  {
    id: 10861,
    acronym: 'MESW',
    name: 'Mestrado em Engenharia de Software',
    courseType: 'M',
    year: 2026,
    url: 'https://sigarra.up.pt/feup/pt/cur_geral.cur_view?pv_curso_id=10861',
    faculties: ['FEUP'],
  },
]

function createHarness(result: StudentCourseMetadataFetchResult) {
  const requestedNmecs: string[] = []
  const replaced: Array<{ nmec: string; rows: StudentCourseMetadataWrite[] }> = []

  const sync = createSyncStudentCourseMetadata({
    source: {
      fetchCourses: async (nmec) => {
        requestedNmecs.push(nmec)
        return result
      },
    },
    courses: {
      findAll: async () => COURSES,
    },
    metadata: {
      replaceForStudent: async (nmec, rows) => {
        replaced.push({ nmec, rows: [...rows] })
        return { written: rows.length }
      },
    },
  })

  return { sync, requestedNmecs, replaced }
}

describe('sync student course metadata use case', () => {
  it('matches faculty and course name case-insensitively and writes every annual course row', async () => {
    const { sync, requestedNmecs, replaced } = createHarness({
      kind: 'ok',
      courses: [
        {
          festId: 123456,
          faculty: 'FEUP',
          courseName: 'Licenciatura em Engenharia Informática e Computação',
        },
      ],
    })

    const result = await sync('up202012345')

    expect(requestedNmecs).toEqual(['202012345'])
    expect(result).toEqual({ kind: 'synced', written: 2, unmatched: [] })
    expect(replaced).toEqual([
      {
        nmec: 'up202012345',
        rows: [
          { courseId: 22841, festId: 123456 },
          { courseId: 22840, festId: 123456 },
        ],
      },
    ])
  })

  it('writes the same course once when the profile repeats it', async () => {
    const { sync, replaced } = createHarness({
      kind: 'ok',
      courses: [
        { festId: 123, faculty: 'FEUP', courseName: 'Mestrado em Engenharia de Software' },
        { festId: 456, faculty: 'feup', courseName: 'mestrado em engenharia de software' },
      ],
    })

    expect(await sync('202012345')).toEqual({ kind: 'synced', written: 1, unmatched: [] })
    expect(replaced[0]!.rows).toEqual([{ courseId: 10861, festId: 456 }])
  })

  it('leaves the cache untouched when a profile course has no local catalog match', async () => {
    const { sync, replaced } = createHarness({
      kind: 'ok',
      courses: [
        { festId: 1, faculty: 'FEUP', courseName: 'Mestrado em Engenharia de Software' },
        { festId: 2, faculty: 'FLUP', courseName: 'Licenciatura em História' },
      ],
    })

    expect(await sync('202012345')).toEqual({
      kind: 'synced',
      written: 0,
      unmatched: [{ festId: 2, faculty: 'FLUP', courseName: 'Licenciatura em História' }],
    })
    expect(replaced).toEqual([])
  })

  it('leaves the cache untouched when the profile lists no courses', async () => {
    const { sync, replaced } = createHarness({ kind: 'ok', courses: [] })

    expect(await sync('202012345')).toEqual({ kind: 'synced', written: 0, unmatched: [] })
    expect(replaced).toEqual([])
  })

  it('does not touch the cache when the profile fetch is unavailable', async () => {
    const { sync, replaced } = createHarness({ kind: 'unavailable' })

    expect(await sync('202012345')).toEqual({ kind: 'unavailable' })
    expect(replaced).toEqual([])
  })

  it('serializes refreshes per student so a slow older snapshot cannot overwrite a newer one', async () => {
    const calls: string[] = []
    let releaseFirst = () => {}
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    const sync = createSyncStudentCourseMetadata({
      source: {
        fetchCourses: async () => {
          const call = calls.length === 0 ? 'first' : 'second'
          calls.push(`fetch:${call}`)
          if (call === 'first') await firstGate
          return {
            kind: 'ok',
            courses: [{ festId: call === 'first' ? 1 : 2, faculty: 'FEUP', courseName: COURSES[0]!.name }],
          }
        },
      },
      courses: { findAll: async () => [COURSES[0]!] },
      metadata: {
        replaceForStudent: async (_nmec, rows) => {
          calls.push(`commit:${rows[0]!.festId}`)
          return { written: rows.length }
        },
      },
    })

    const first = sync('202012345')
    const second = sync('202012345')
    releaseFirst()
    await Promise.all([first, second])

    expect(calls).toEqual(['fetch:first', 'commit:1', 'fetch:second', 'commit:2'])
  })
})
