import { describe, expect, it } from 'bun:test'

import { findExchangePermutationViolation, type ExchangeMove } from '@/domain/services/exchange-permutation'

const OCCURRENCE_ID = 587177
const OCCURRENCE_YEAR = 2025

function move(overrides: Partial<ExchangeMove> = {}): ExchangeMove {
  return {
    participantId: 'up202000001',
    occurrenceId: OCCURRENCE_ID,
    occurrenceYear: OCCURRENCE_YEAR,
    fromClassId: 501,
    toClassId: 502,
    ...overrides,
  }
}

describe('exchange permutation', () => {
  it('accepts a two-student swap', () => {
    expect(
      findExchangePermutationViolation([
        move({ participantId: 'up202000001', fromClassId: 501, toClassId: 502 }),
        move({ participantId: 'up202000002', fromClassId: 502, toClassId: 501 }),
      ]),
    ).toBeNull()
  })

  it('accepts an N-way cycle', () => {
    expect(
      findExchangePermutationViolation([
        move({ participantId: 'up202000001', fromClassId: 501, toClassId: 502 }),
        move({ participantId: 'up202000002', fromClassId: 502, toClassId: 503 }),
        move({ participantId: 'up202000003', fromClassId: 503, toClassId: 501 }),
      ]),
    ).toBeNull()
  })

  it('accepts independent swaps in different occurrences', () => {
    expect(
      findExchangePermutationViolation([
        move({ participantId: 'up202000001', fromClassId: 501, toClassId: 502 }),
        move({ participantId: 'up202000002', fromClassId: 502, toClassId: 501 }),
        move({
          participantId: 'up202000001',
          occurrenceId: 587178,
          fromClassId: 601,
          toClassId: 602,
        }),
        move({
          participantId: 'up202000002',
          occurrenceId: 587178,
          fromClassId: 602,
          toClassId: 601,
        }),
      ]),
    ).toBeNull()
  })

  it('rejects a set of moves that is not closed', () => {
    expect(
      findExchangePermutationViolation([
        move({ participantId: 'up202000001', fromClassId: 501, toClassId: 502 }),
        move({ participantId: 'up202000002', fromClassId: 503, toClassId: 504 }),
      ]),
    ).toEqual({
      kind: 'not-closed',
      occurrenceId: OCCURRENCE_ID,
      occurrenceYear: OCCURRENCE_YEAR,
    })
  })

  it('rejects the same class being given up twice', () => {
    expect(
      findExchangePermutationViolation([
        move({ participantId: 'up202000001', fromClassId: 501, toClassId: 502 }),
        move({ participantId: 'up202000002', fromClassId: 501, toClassId: 503 }),
      ]),
    ).toEqual({
      kind: 'class-given-twice',
      occurrenceId: OCCURRENCE_ID,
      occurrenceYear: OCCURRENCE_YEAR,
      classId: 501,
    })
  })

  it('rejects the same class being received twice', () => {
    expect(
      findExchangePermutationViolation([
        move({ participantId: 'up202000001', fromClassId: 501, toClassId: 502 }),
        move({ participantId: 'up202000002', fromClassId: 503, toClassId: 502 }),
      ]),
    ).toEqual({
      kind: 'class-received-twice',
      occurrenceId: OCCURRENCE_ID,
      occurrenceYear: OCCURRENCE_YEAR,
      classId: 502,
    })
  })

  it('rejects a participant moving from a class into the same class', () => {
    expect(
      findExchangePermutationViolation([move({ participantId: 'up202000001', fromClassId: 501, toClassId: 501 })]),
    ).toEqual({ kind: 'self-move', participantId: 'up202000001', classId: 501 })
  })

  it('rejects one participant contributing two moves to the same occurrence', () => {
    expect(
      findExchangePermutationViolation([
        move({ participantId: 'up202000001', fromClassId: 501, toClassId: 502 }),
        move({ participantId: 'up202000001', fromClassId: 503, toClassId: 504 }),
      ]),
    ).toEqual({
      kind: 'duplicate-participant-move',
      participantId: 'up202000001',
      occurrenceId: OCCURRENCE_ID,
      occurrenceYear: OCCURRENCE_YEAR,
    })
  })

  it('rejects a cycle with only one participant', () => {
    expect(findExchangePermutationViolation([])).toEqual({ kind: 'too-few-participants', participants: 0 })
    expect(
      findExchangePermutationViolation([move({ participantId: 'up202000001', fromClassId: 501, toClassId: 502 })]),
    ).toEqual({ kind: 'too-few-participants', participants: 1 })
  })
})
