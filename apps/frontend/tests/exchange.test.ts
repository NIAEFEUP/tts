import { describe, expect, it } from 'bun:test'

import type { ClassInfo, Student } from '../src/@types'
import { filterExchangeableStudents } from '../src/utils/exchange'

const classInfo = (id: number, name: string): ClassInfo => ({
  id,
  name,
  filteredTeachers: [],
  slots: [],
})

const student = (mecNumber: number, className?: string): Student => ({
  userId: `up2020${String(mecNumber).padStart(5, '0')}`,
  name: `Student ${mecNumber}`,
  mecNumber,
  classInfo: className ? classInfo(mecNumber, className) : undefined,
})

describe('filterExchangeableStudents', () => {
  it('regression #1169: hides students in the issuer class and keeps other classes', () => {
    const students = [student(1, '1MESW02'), student(2, '1MESW01'), student(3)]

    expect(filterExchangeableStudents(students, '1MESW02').map((row) => row.mecNumber)).toEqual([2])
  })

  it('hides every student while the issuer class is unknown', () => {
    const students = [student(1, '1MESW02'), student(2, '1MESW01')]

    expect(filterExchangeableStudents(students, null)).toEqual([])
  })
})
