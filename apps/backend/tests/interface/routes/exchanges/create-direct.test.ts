import { describe, expect, it } from 'bun:test'

import type { ClassSlot, ClassWithSlots } from '@/domain/ports/class.repository'
import type { StudentEnrollment } from '@/domain/ports/enrollment.repository'
import type { ExchangePeriod } from '@/domain/ports/exchange-period.repository'
import type { ExchangeRequest } from '@/domain/ports/exchange.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'

import { TEST_USER } from '../support/auth-test-utils'
import { makeClass, registerCatalogAuthGuard } from '../support/catalog-test-utils'
import { CLAIMER, OPEN_PERIODS, OTHER_ADMIN, STRANGER, createExchangesApp } from '../support/exchange-test-utils'
import { FORBIDDEN_BODY, VALIDATION_ERROR_BODY } from '../support/http-test-utils'

// Two course units, each with two classes: BD (587177/2025) and a second unit
// (587179/2025). TEST_USER holds the first class of each, CLAIMER the second.
const BD = { occurrenceId: 587177, occurrenceYear: 2025 }
const OTHER = { occurrenceId: 587179, occurrenceYear: 2025 }

const slot = (id: number, lessonType: string, dayOfWeek: number, startMinute: number): ClassSlot => ({
  id,
  lessonType,
  dayOfWeek,
  startMinute,
  durationMin: 120,
  location: null,
  professors: [],
})

const BD_1 = makeClass({ id: 501, name: '2LEIC01', slots: [slot(1, 'TP', 1, 600)] })
const BD_2 = makeClass({ id: 504, name: '2LEIC04', slots: [slot(2, 'TP', 2, 600)] })
const OTHER_1 = makeClass({ ...OTHER, id: 601, name: '2LEIC01', slots: [slot(3, 'TP', 3, 600)] })
const OTHER_2 = makeClass({ ...OTHER, id: 602, name: '2LEIC02', slots: [slot(4, 'TP', 4, 600)] })
const CLASSES = [BD_1, BD_2, OTHER_1, OTHER_2]

const ENROLLED = { [TEST_USER.id]: [BD_1.id, OTHER_1.id], [CLAIMER.id]: [BD_2.id, OTHER_2.id] }

const freshOf = (classRow: ClassWithSlots): ScheduleEnrollment => ({
  occurrenceId: classRow.occurrenceId,
  occurrenceYear: classRow.occurrenceYear,
  className: classRow.name,
})

const mine = (occurrence: typeof BD, fromClassId: number, toClassId: number) => ({
  ...occurrence,
  fromClassId,
  toClassId,
})

const theirs = (occurrence: typeof BD, fromClassId: number, toClassId: number) => ({
  userId: CLAIMER.id,
  ...mine(occurrence, fromClassId, toClassId),
})

/** A two-student swap over BD: the creator moves 501 → 504, the other student 504 → 501. */
const BD_SWAP = [mine(BD, BD_1.id, BD_2.id), theirs(BD, BD_2.id, BD_1.id)]
const OTHER_SWAP = [mine(OTHER, OTHER_1.id, OTHER_2.id), theirs(OTHER, OTHER_2.id, OTHER_1.id)]

const directBody = (items: unknown[] = BD_SWAP) => ({ type: 'DIRECT', items })

function createApp(options: Parameters<typeof createExchangesApp>[0] = {}) {
  return createExchangesApp({
    classes: CLASSES,
    enrolledClassIds: ENROLLED,
    knownUsers: [CLAIMER],
    ...options,
  })
}

const postDirect = (post: ReturnType<typeof createExchangesApp>['post'], body: unknown, query = '') =>
  post(`/v1/exchanges${query}`, { body })

describe('create direct exchange route', () => {
  const guardApp = createApp()
  registerCatalogAuthGuard(guardApp.app, [{ method: 'POST', path: '/v1/exchanges', body: directBody() }])

  it('creates a two-student swap over one course unit as two items', async () => {
    const { post, store } = createApp()

    const { status, contentType, body } = await postDirect(post, directBody())

    expect(status).toBe(201)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({
      id: 'offer-1',
      type: 'DIRECT',
      status: 'MATCHED',
      message: null,
      targetUserId: CLAIMER.id,
      ...BD,
      fromClassId: BD_1.id,
      toClassId: BD_2.id,
      cycle: { status: 'PENDING', adminState: 'UNTREATED', origin: 'DIRECT', lastValidatedAt: null },
    })
    const { cycle } = body as { cycle: { items: unknown[] } }
    expect(cycle.items).toEqual([
      {
        userId: TEST_USER.id,
        ...BD,
        fromClassId: BD_1.id,
        toClassId: BD_2.id,
        status: 'PENDING',
        acceptedAt: null,
        statusReason: null,
      },
      {
        userId: CLAIMER.id,
        ...BD,
        fromClassId: BD_2.id,
        toClassId: BD_1.id,
        status: 'PENDING',
        acceptedAt: null,
        statusReason: null,
      },
    ])
    expect(store.get('offer-1')).toMatchObject({ creatorId: TEST_USER.id, targetUserId: CLAIMER.id })
  })

  it('creates a swap over two course units as four items, both applied together', async () => {
    const { post } = createApp()

    const { status, body } = await postDirect(post, directBody([...BD_SWAP, ...OTHER_SWAP]))

    expect(status).toBe(201)
    const { cycle } = body as { cycle: { items: { userId: string; occurrenceId: number }[] } }
    expect(cycle.items).toHaveLength(4)
    expect(cycle.items.map((item) => [item.userId, item.occurrenceId])).toEqual([
      [TEST_USER.id, BD.occurrenceId],
      [TEST_USER.id, OTHER.occurrenceId],
      [CLAIMER.id, BD.occurrenceId],
      [CLAIMER.id, OTHER.occurrenceId],
    ])
  })

  it('accepts an explicit userId equal to the session user', async () => {
    const { post } = createApp()

    const { status } = await postDirect(post, directBody([{ userId: TEST_USER.id, ...BD_SWAP[0] }, BD_SWAP[1]]))

    expect(status).toBe(201)
  })

  // Every failure below rejects the whole bundle: nothing is stored, so with
  // two course units the valid one is not applied either.
  const rejections: [string, unknown[], Parameters<typeof createApp>[0], number, string][] = [
    ['a self-swap (fromClassId === toClassId)', [mine(BD, 501, 501), theirs(BD, 504, 504)], {}, 400, 'invalid-class'],
    [
      'a class outside the occurrence',
      [mine(BD, BD_1.id, OTHER_2.id), theirs(BD, OTHER_2.id, BD_1.id)],
      {},
      400,
      'invalid-class',
    ],
    ['an unknown class', [mine(BD, BD_1.id, 999), theirs(BD, 999, BD_1.id)], {}, 400, 'invalid-class'],
    [
      'an unknown occurrence',
      [mine({ occurrenceId: 1, occurrenceYear: 2025 }, 1, 2), theirs({ occurrenceId: 1, occurrenceYear: 2025 }, 2, 1)],
      {},
      404,
      'not-found',
    ],
    [
      'moves by the creator only',
      [mine(BD, BD_1.id, BD_2.id), mine(OTHER, OTHER_1.id, OTHER_2.id)],
      {},
      400,
      'invalid-participants',
    ],
    [
      'three students',
      [...BD_SWAP, { ...theirs(OTHER, OTHER_2.id, OTHER_1.id), userId: 'up202099997' }],
      {},
      400,
      'invalid-participants',
    ],
    [
      'moves by two other students and not the creator',
      [theirs(BD, BD_2.id, BD_1.id), { ...mine(BD, BD_1.id, BD_2.id), userId: 'up202099997' }],
      {},
      400,
      'invalid-participants',
    ],
    [
      'a one-sided swap',
      [mine(BD, BD_1.id, BD_2.id), theirs(OTHER, OTHER_2.id, OTHER_1.id)],
      {},
      400,
      'invalid-permutation',
    ],
    ['an unknown other student', BD_SWAP, { knownUsers: [] }, 404, 'not-found'],
    [
      'a creator not enrolled in the class they give up',
      BD_SWAP,
      { enrolledClassIds: { ...ENROLLED, [TEST_USER.id]: [OTHER_1.id] } },
      400,
      'not-enrolled',
    ],
    [
      'the other student not enrolled in the class they give up',
      BD_SWAP,
      { enrolledClassIds: { ...ENROLLED, [CLAIMER.id]: [OTHER_2.id] } },
      400,
      'not-enrolled',
    ],
    [
      'one valid and one invalid course unit',
      [...BD_SWAP, ...OTHER_SWAP],
      { enrolledClassIds: { ...ENROLLED, [CLAIMER.id]: [BD_2.id] } },
      400,
      'not-enrolled',
    ],
    [
      'a closed period for one of the occurrences',
      [...BD_SWAP, ...OTHER_SWAP],
      {
        exchangePeriods: OPEN_PERIODS.filter((period: ExchangePeriod) => period.occurrenceId !== OTHER.occurrenceId),
      },
      400,
      'exchange-period-closed',
    ],
  ]

  for (const [label, items, options, expectedStatus, code] of rejections) {
    it(`rejects ${label} without writing exchange rows`, async () => {
      const { post, store } = createApp(options)

      const { status, body } = await postDirect(post, directBody(items))

      expect(status).toBe(expectedStatus)
      expect(body).toMatchObject({ code })
      expect(store.size).toBe(0)
    })
  }

  it('rejects a creator whose Sigarra class changed without exchange writes', async () => {
    const { post, store } = createApp({
      scheduleSync: {
        fetchEnrollments: async (userId) => (userId === TEST_USER.id ? [] : [freshOf(BD_2), freshOf(OTHER_2)]),
      },
    })

    const { status, body } = await postDirect(post, directBody())

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'exchange-enrollment-stale' })
    expect(store.size).toBe(0)
  })

  it('rejects when the other participant no longer holds their class in Sigarra', async () => {
    const { post, store } = createApp({
      scheduleSync: {
        fetchEnrollments: async (userId) => (userId === TEST_USER.id ? [freshOf(BD_1), freshOf(OTHER_1)] : []),
      },
    })

    const { status, body } = await postDirect(post, directBody())

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'exchange-enrollment-stale' })
    expect(store.size).toBe(0)
  })

  it('rejects a direct exchange when Sigarra is unavailable without exchange writes', async () => {
    const { post, store } = createApp({
      scheduleSync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
    })

    const { status, body } = await postDirect(post, directBody())

    expect(status).toBe(503)
    expect(body).toMatchObject({ code: 'sigarra-unavailable' })
    expect(store.size).toBe(0)
  })

  it('rejects a direct exchange when a fresh Sigarra class is missing from the catalog without exchange writes', async () => {
    const { post, store } = createApp({
      scheduleSync: {
        fetchEnrollments: async () => [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
      },
    })

    const { status, body } = await postDirect(post, directBody())

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'schedule-classes-not-found' })
    expect((body as { error: string }).error).not.toContain('2LEIC99')
    expect(store.size).toBe(0)
  })

  it('rejects a swap that would overlap a class the student keeps', async () => {
    // The creator keeps a practical class on Tuesday 10:00, exactly when BD_2 meets.
    const keptElsewhere: StudentEnrollment = {
      occurrence: {
        id: 999001,
        year: 2025,
        semester: 1,
        url: 'https://example.test',
        courseUnit: { id: 1, acronym: 'XX', name: 'Other' },
      },
      class: {
        id: 999,
        name: '2LEIC09',
        vacancies: null,
        slots: [{ ...slot(9, 'PL', 2, 660), location: null, professors: [] }],
      },
    }
    const { post, store } = createApp({ enrollments: { [TEST_USER.id]: [keptElsewhere] } })

    const { status, body } = await postDirect(post, directBody())

    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'classes-overlap' })
    expect(store.size).toBe(0)
  })

  it('rejects a swap whose destination overlaps a class kept in a moved occurrence', async () => {
    // The creator keeps another BD class on Thursday 10:00, when OTHER_2 meets.
    const keptInMovedOccurrence: StudentEnrollment = {
      occurrence: {
        id: BD.occurrenceId,
        year: BD.occurrenceYear,
        semester: 1,
        url: 'https://example.test',
        courseUnit: { id: 2, acronym: 'BD', name: 'Bases de Dados' },
      },
      class: {
        id: 505,
        name: '2LEIC05',
        vacancies: null,
        slots: [{ ...slot(10, 'TP', 4, 600), location: null, professors: [] }],
      },
    }
    const { post, store } = createApp({ enrollments: { [TEST_USER.id]: [keptInMovedOccurrence] } })

    const { status, body } = await postDirect(post, directBody([...BD_SWAP, ...OTHER_SWAP]))

    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'classes-overlap' })
    expect(store.size).toBe(0)
  })

  it('ignores an overlap with a lecture (T), as the legacy check did', async () => {
    const lecture: StudentEnrollment = {
      occurrence: {
        id: 999001,
        year: 2025,
        semester: 1,
        url: 'https://example.test',
        courseUnit: { id: 1, acronym: 'XX', name: 'Other' },
      },
      class: { id: 999, name: '2LEIC09', vacancies: null, slots: [slot(9, 'T', 2, 660)] },
    }
    const { post } = createApp({ enrollments: { [TEST_USER.id]: [lecture] } })

    const { status } = await postDirect(post, directBody())

    expect(status).toBe(201)
  })

  it('rejects an identical pending direct exchange with 409 duplicate-request', async () => {
    const { post, store } = createApp()
    await postDirect(post, directBody())

    // Same moves, listed in another order.
    const { status, body } = await postDirect(post, directBody([BD_SWAP[1], BD_SWAP[0]]))

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'duplicate-request' })
    expect(store.size).toBe(1)
  })

  it('replaces an identical pending direct exchange with ?replace=true', async () => {
    const { post, store } = createApp()
    await postDirect(post, directBody())

    const { status, body } = await postDirect(post, directBody(), '?replace=true')

    expect(status).toBe(201)
    expect(body).toMatchObject({ id: 'offer-2' })
    expect(store.get('offer-1')).toMatchObject({ status: 'CANCELLED' })
  })

  it('answers 409 duplicate-request-by-other-student when the other student already proposed the swap', async () => {
    const creator = createApp()
    const created = await postDirect(creator.post, directBody())
    const offer = creator.store.get((created.body as { id: string }).id) as ExchangeRequest

    const mirrored = directBody([BD_SWAP[1], { ...BD_SWAP[0], userId: TEST_USER.id }])
    const { post, store } = createApp({ sessionUser: CLAIMER, offers: [offer], knownUsers: [TEST_USER] })
    const { status, body } = await postDirect(post, mirrored, '?replace=true')

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'duplicate-request-by-other-student' })
    expect(store.get(offer.id)).toMatchObject({ status: 'MATCHED' })
  })

  const invalidBodies: [string, unknown][] = [
    ['zero items', directBody([])],
    ['a single item', directBody([BD_SWAP[0]])],
    ['a message', { ...directBody(), message: 'not allowed' }],
    ['33 items', directBody(Array.from({ length: 33 }, () => BD_SWAP[0]))],
  ]

  for (const [label, body] of invalidBodies) {
    it(`rejects ${label} with a 422 before writing`, async () => {
      const { post, store } = createApp()

      const response = await postDirect(post, body)

      expect(response.status).toBe(422)
      expect(response.body).toEqual(VALIDATION_ERROR_BODY)
      expect(store.size).toBe(0)
    })
  }

  it('lets either student accept, and the cycle is ACCEPTED only after both did', async () => {
    const creatorApp = createApp()
    const created = await postDirect(creatorApp.post, directBody([...BD_SWAP, ...OTHER_SWAP]))
    const offer = creatorApp.store.get((created.body as { id: string }).id) as ExchangeRequest

    const afterCreator = await creatorApp.post(`/v1/exchanges/${offer.id}/accept`)
    expect(afterCreator.status).toBe(200)
    expect(afterCreator.body).toMatchObject({ status: 'PENDING' })

    const claimerApp = createApp({ sessionUser: CLAIMER, offers: [creatorApp.store.get(offer.id) as ExchangeRequest] })
    const afterBoth = await claimerApp.post(`/v1/exchanges/${offer.id}/accept`)
    expect(afterBoth.status).toBe(200)
    expect(afterBoth.body).toMatchObject({ status: 'ACCEPTED' })
  })

  it('refuses to withdraw a direct exchange as if it were a claim', async () => {
    const creatorApp = createApp()
    await postDirect(creatorApp.post, directBody())

    for (const actor of [TEST_USER, CLAIMER, OTHER_ADMIN]) {
      const { del, store } = createApp({
        sessionUser: actor,
        offers: [...creatorApp.store.values()],
      })
      const { status, body } = await del('/v1/exchanges/offer-1/claim')

      expect(status).toBe(409)
      expect(body).toMatchObject({ code: 'direct-exchange' })
      expect(store.get('offer-1')).toMatchObject({ status: 'MATCHED' })
    }
  })

  it('forbids a stranger from withdrawing a direct exchange as if it were a claim', async () => {
    const creatorApp = createApp()
    await postDirect(creatorApp.post, directBody())
    const { del, store } = createApp({
      sessionUser: STRANGER,
      offers: [...creatorApp.store.values()],
    })

    const { status, body } = await del('/v1/exchanges/offer-1/claim')

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
    expect(store.get('offer-1')).toMatchObject({ status: 'MATCHED' })
  })
})
