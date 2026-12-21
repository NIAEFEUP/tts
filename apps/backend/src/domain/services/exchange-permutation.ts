/**
 * One participant's move inside a cycle: the class they give up and the class
 * they take, within one occurrence.
 */
export type ExchangeMove = {
  participantId: string
  occurrenceId: number
  occurrenceYear: number
  fromClassId: number
  toClassId: number
}

/** Why a set of moves is not a closed permutation. */
export type ExchangePermutationViolation =
  | { kind: 'too-few-participants'; participants: number }
  | { kind: 'self-move'; participantId: string; classId: number }
  | {
      kind: 'duplicate-participant-move'
      participantId: string
      occurrenceId: number
      occurrenceYear: number
    }
  | { kind: 'class-given-twice'; occurrenceId: number; occurrenceYear: number; classId: number }
  | { kind: 'class-received-twice'; occurrenceId: number; occurrenceYear: number; classId: number }
  | { kind: 'not-closed'; occurrenceId: number; occurrenceYear: number }

type OccurrenceMoves = {
  occurrenceId: number
  occurrenceYear: number
  from: Set<number>
  to: Set<number>
}

const occurrenceKey = (move: ExchangeMove) => `${move.occurrenceId}:${move.occurrenceYear}`

/**
 * Checks that the moves form a closed permutation, per occurrence: every class
 * given up is also taken by someone, no class is given or received twice, and
 * no participant moves twice within the same occurrence.
 *
 * A valid two-student swap is `A -> B` plus `B -> A`. The rule is shared by
 * every cycle-producing flow (direct creation, marketplace claims and urgent
 * assignments), so a cycle cannot be built with one side missing or with two
 * moves into the same class.
 */
export function findExchangePermutationViolation(moves: readonly ExchangeMove[]): ExchangePermutationViolation | null {
  const participants = new Set<string>()
  const participantOccurrences = new Set<string>()
  const byOccurrence = new Map<string, OccurrenceMoves>()

  for (const move of moves) {
    if (move.fromClassId === move.toClassId) {
      return { kind: 'self-move', participantId: move.participantId, classId: move.fromClassId }
    }

    participants.add(move.participantId)

    const key = occurrenceKey(move)
    const participantOccurrence = `${move.participantId}:${key}`
    if (participantOccurrences.has(participantOccurrence)) {
      return {
        kind: 'duplicate-participant-move',
        participantId: move.participantId,
        occurrenceId: move.occurrenceId,
        occurrenceYear: move.occurrenceYear,
      }
    }
    participantOccurrences.add(participantOccurrence)

    const occurrence = byOccurrence.get(key) ?? {
      occurrenceId: move.occurrenceId,
      occurrenceYear: move.occurrenceYear,
      from: new Set<number>(),
      to: new Set<number>(),
    }
    if (occurrence.from.has(move.fromClassId)) {
      return {
        kind: 'class-given-twice',
        occurrenceId: move.occurrenceId,
        occurrenceYear: move.occurrenceYear,
        classId: move.fromClassId,
      }
    }
    if (occurrence.to.has(move.toClassId)) {
      return {
        kind: 'class-received-twice',
        occurrenceId: move.occurrenceId,
        occurrenceYear: move.occurrenceYear,
        classId: move.toClassId,
      }
    }

    occurrence.from.add(move.fromClassId)
    occurrence.to.add(move.toClassId)
    byOccurrence.set(key, occurrence)
  }

  if (participants.size < 2) return { kind: 'too-few-participants', participants: participants.size }

  for (const occurrence of byOccurrence.values()) {
    const isClosed =
      occurrence.from.size === occurrence.to.size && [...occurrence.from].every((classId) => occurrence.to.has(classId))
    if (!isClosed) {
      return {
        kind: 'not-closed',
        occurrenceId: occurrence.occurrenceId,
        occurrenceYear: occurrence.occurrenceYear,
      }
    }
  }

  return null
}
