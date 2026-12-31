import { describe, expect, it } from 'bun:test'

import {
  REVALIDATION_CANCELLED_REASON,
  REVALIDATION_INVALID_REASON,
} from '@/application/use-cases/exchange/revalidate-cycle'
import type { ClassSlot, ClassWithSlots } from '@/domain/ports/class.repository'
import type { StudentEnrollment } from '@/domain/ports/enrollment.repository'
import type { ExchangeRequest } from '@/domain/ports/exchange.repository'
import type { ScheduleEnrollment } from '@/domain/ports/schedule-sync'
import { TEST_USER } from '../support/auth-test-utils'
import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  CLAIMER,
  FROM_CLASS_ID,
  FROM_CLASS_NAME,
  OTHER_ADMIN,
  REVALIDATED_AT,
  TO_CLASS_ID,
  TO_CLASS_NAME,
  buildClaimedOffer,
  buildOffer,
  createExchangesApp,
} from '../support/exchange-test-utils'
import type { ExchangesAppOptions } from '../support/exchange-test-utils'
import { FORBIDDEN_BODY } from '../support/http-test-utils'

const REVALIDATE_PATH = '/v1/exchanges/offer-1/revalidate'
const OTHER_OCCURRENCE_ID = 586990
const OTHER_OCCURRENCE_YEAR = 2026
const HELD_CLASS_ID = 610
const HELD_CLASS_NAME = '2MIEIC03'

function slot(overrides: Partial<ClassSlot> = {}): ClassSlot {
  return {
    id: 901,
    lessonType: 'TP',
    dayOfWeek: 2,
    startMinute: 570,
    durationMin: 90,
    location: null,
    professors: [],
    ...overrides,
  }
}

/** One enrollment as `GET /users/me/enrollments` returns it, with the move's occurrence by default. */
function enrollment(
  classId: number,
  className: string,
  { occurrenceId = 587177, occurrenceYear = 2025 }: { occurrenceId?: number; occurrenceYear?: number } = {},
  slots: ClassSlot[] = [],
): StudentEnrollment {
  return {
    occurrence: {
      id: occurrenceId,
      year: occurrenceYear,
      semester: 1,
      url: `https://sigarra.up.pt/feup/pt/ucurr_geral.ficha_uc_view?pv_ocorrencia_id=${occurrenceId}`,
      courseUnit: { id: 0, acronym: 'UC', name: 'Course unit' },
    },
    class: { id: classId, name: className, vacancies: null, slots },
  }
}

/** The creator holds the class they offer; the claimer holds the class it asks for. */
const BASE_ENROLLMENTS: Record<string, StudentEnrollment[]> = {
  [TEST_USER.id]: [enrollment(FROM_CLASS_ID, '1LEIC01')],
  [CLAIMER.id]: [enrollment(TO_CLASS_ID, '1LEIC06')],
}

/** The class the creator joins: its lesson is what the swap brings in. */
const JOINED_CLASSES: ClassWithSlots[] = [
  {
    id: FROM_CLASS_ID,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    name: '1LEIC01',
    vacancies: null,
    filteredTeachers: [],
    slots: [],
  },
  {
    id: TO_CLASS_ID,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    name: '1LEIC06',
    vacancies: null,
    filteredTeachers: [],
    slots: [slot()],
  },
]

/** Another course unit the creator holds, with a lesson that runs into the joined one. */
const HEAVY_WEEK = enrollment(
  HELD_CLASS_ID,
  HELD_CLASS_NAME,
  { occurrenceId: OTHER_OCCURRENCE_ID, occurrenceYear: OTHER_OCCURRENCE_YEAR },
  [slot({ id: 902, startMinute: 630, durationMin: 120 })],
)

const DIRECT_Y_FROM = 701
const DIRECT_Y_TO = 702

const daySlot = (id: number, dayOfWeek: number): ClassSlot =>
  slot({ id, dayOfWeek, startMinute: 600, durationMin: 120 })

/** A two-course-unit DIRECT swap where each outgoing class clashes with the other destination. */
function directSwapOffer(): ExchangeRequest {
  const createdAt = new Date('2026-11-30T10:00:00.000Z')
  const move = (
    userId: string,
    occurrence: { occurrenceId: number; occurrenceYear: number },
    fromClassId: number,
    toClassId: number,
  ) => ({
    userId,
    ...occurrence,
    fromClassId,
    toClassId,
    status: 'PENDING' as const,
    acceptedAt: null,
    statusReason: null,
  })
  return {
    id: 'offer-1',
    creatorId: TEST_USER.id,
    targetUserId: CLAIMER.id,
    type: 'DIRECT',
    status: 'MATCHED',
    message: null,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    fromClassId: FROM_CLASS_ID,
    toClassId: TO_CLASS_ID,
    createdAt,
    updatedAt: createdAt,
    cycle: {
      id: 'cycle-offer-1',
      status: 'PENDING',
      adminState: 'UNTREATED',
      origin: 'DIRECT',
      lastValidatedAt: null,
      createdAt,
      updatedAt: createdAt,
      items: [
        move(TEST_USER.id, { occurrenceId: 587177, occurrenceYear: 2025 }, FROM_CLASS_ID, TO_CLASS_ID),
        move(
          TEST_USER.id,
          { occurrenceId: OTHER_OCCURRENCE_ID, occurrenceYear: OTHER_OCCURRENCE_YEAR },
          DIRECT_Y_FROM,
          DIRECT_Y_TO,
        ),
        move(CLAIMER.id, { occurrenceId: 587177, occurrenceYear: 2025 }, TO_CLASS_ID, FROM_CLASS_ID),
        move(
          CLAIMER.id,
          { occurrenceId: OTHER_OCCURRENCE_ID, occurrenceYear: OTHER_OCCURRENCE_YEAR },
          DIRECT_Y_TO,
          DIRECT_Y_FROM,
        ),
      ],
    },
  }
}

const DIRECT_ENROLLMENTS: Record<string, StudentEnrollment[]> = {
  [TEST_USER.id]: [
    enrollment(FROM_CLASS_ID, 'X1', { occurrenceId: 587177, occurrenceYear: 2025 }, [daySlot(201, 1)]),
    enrollment(DIRECT_Y_FROM, 'Y1', { occurrenceId: OTHER_OCCURRENCE_ID, occurrenceYear: OTHER_OCCURRENCE_YEAR }, [
      daySlot(202, 2),
    ]),
  ],
  [CLAIMER.id]: [
    enrollment(TO_CLASS_ID, 'X2', { occurrenceId: 587177, occurrenceYear: 2025 }, [daySlot(203, 2)]),
    enrollment(DIRECT_Y_TO, 'Y2', { occurrenceId: OTHER_OCCURRENCE_ID, occurrenceYear: OTHER_OCCURRENCE_YEAR }, [
      daySlot(204, 1),
    ]),
  ],
}

const DIRECT_CLASSES: ClassWithSlots[] = [
  {
    id: FROM_CLASS_ID,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    name: 'X1',
    vacancies: null,
    filteredTeachers: [],
    slots: [daySlot(201, 1)],
  },
  {
    id: TO_CLASS_ID,
    occurrenceId: 587177,
    occurrenceYear: 2025,
    name: 'X2',
    vacancies: null,
    filteredTeachers: [],
    slots: [daySlot(203, 2)],
  },
  {
    id: DIRECT_Y_FROM,
    occurrenceId: OTHER_OCCURRENCE_ID,
    occurrenceYear: OTHER_OCCURRENCE_YEAR,
    name: 'Y1',
    vacancies: null,
    filteredTeachers: [],
    slots: [daySlot(202, 2)],
  },
  {
    id: DIRECT_Y_TO,
    occurrenceId: OTHER_OCCURRENCE_ID,
    occurrenceYear: OTHER_OCCURRENCE_YEAR,
    name: 'Y2',
    vacancies: null,
    filteredTeachers: [],
    slots: [daySlot(204, 1)],
  },
]

const BASE_ENROLLED_CLASS_IDS = { [TEST_USER.id]: [FROM_CLASS_ID], [CLAIMER.id]: [TO_CLASS_ID] }
const DIRECT_ENROLLED_CLASS_IDS = {
  [TEST_USER.id]: [FROM_CLASS_ID, DIRECT_Y_FROM],
  [CLAIMER.id]: [TO_CLASS_ID, DIRECT_Y_TO],
}

const FRESH_CREATOR: ScheduleEnrollment = {
  occurrenceId: 587177,
  occurrenceYear: 2025,
  className: FROM_CLASS_NAME,
}
const FRESH_CLAIMER: ScheduleEnrollment = {
  occurrenceId: 587177,
  occurrenceYear: 2025,
  className: TO_CLASS_NAME,
}

function revalidateApp(options: ExchangesAppOptions = {}) {
  return createExchangesApp({
    offers: [buildClaimedOffer()],
    enrollments: BASE_ENROLLMENTS,
    classes: JOINED_CLASSES,
    enrolledClassIds: BASE_ENROLLED_CLASS_IDS,
    ...options,
  })
}

describe('exchange revalidate routes', () => {
  registerCatalogAuthGuard(revalidateApp().app, [{ method: 'POST', path: REVALIDATE_PATH }])

  it('validates a swap whose moves are all still enrolled and bumps the timestamp', async () => {
    const { post, store } = revalidateApp()

    const { status, contentType, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(contentType).toMatch(/^application\/json/)
    expect(body).toMatchObject({
      valid: true,
      conflicts: [],
      cycle: {
        id: 'cycle-offer-1',
        status: 'PENDING',
        lastValidatedAt: REVALIDATED_AT.toISOString(),
        items: [
          { userId: TEST_USER.id, status: 'PENDING', statusReason: null },
          { userId: CLAIMER.id, status: 'PENDING', statusReason: null },
        ],
      },
    })
    expect(store.get('offer-1')).toMatchObject({ status: 'MATCHED' })
    expect(store.get('offer-1')?.cycle?.items.every((item) => item.status === 'PENDING')).toBe(true)
  })

  it('invalidates the move whose student no longer holds the class they give up', async () => {
    const { post, store } = revalidateApp({
      enrollments: { [CLAIMER.id]: BASE_ENROLLMENTS[CLAIMER.id] },
    })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      valid: false,
      conflicts: [],
      cycle: {
        status: 'CANCELLED',
        items: [
          {
            userId: TEST_USER.id,
            fromClassId: FROM_CLASS_ID,
            status: 'INVALID',
            statusReason: REVALIDATION_INVALID_REASON,
          },
          {
            userId: CLAIMER.id,
            status: 'CANCELLED',
            statusReason: REVALIDATION_CANCELLED_REASON,
          },
        ],
      },
    })
    expect(store.get('offer-1')?.status).toBe('CANCELLED')
  })

  it('reports a clash with another course unit without changing the verdict', async () => {
    const { post, store } = revalidateApp({
      enrollments: { ...BASE_ENROLLMENTS, [TEST_USER.id]: [BASE_ENROLLMENTS[TEST_USER.id][0], HEAVY_WEEK] },
    })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      valid: true,
      cycle: { status: 'PENDING' },
      conflicts: [
        {
          userId: TEST_USER.id,
          taken: { id: 901, dayOfWeek: 2, startMinute: 570, durationMin: 90 },
          held: { id: 902, dayOfWeek: 2, startMinute: 630, durationMin: 120 },
          heldOccurrenceId: OTHER_OCCURRENCE_ID,
          heldOccurrenceYear: OTHER_OCCURRENCE_YEAR,
          heldClassId: HELD_CLASS_ID,
          heldClassName: HELD_CLASS_NAME,
        },
      ],
    })
    expect(store.get('offer-1')).toMatchObject({ status: 'MATCHED' })
    expect(store.get('offer-1')?.cycle?.items.every((item) => item.status === 'PENDING')).toBe(true)
  })

  it('ignores outgoing classes from other moves in a multi-course-unit direct swap', async () => {
    const { post, store } = revalidateApp({
      offers: [directSwapOffer()],
      enrollments: DIRECT_ENROLLMENTS,
      classes: DIRECT_CLASSES,
      enrolledClassIds: DIRECT_ENROLLED_CLASS_IDS,
    })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      valid: true,
      conflicts: [],
      cycle: { status: 'PENDING' },
    })
    expect(store.get('offer-1')).toMatchObject({ status: 'MATCHED' })
  })

  it('lets the claimer revalidate, since they are a participant', async () => {
    const { post } = revalidateApp({ sessionUser: CLAIMER })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({ valid: true })
  })

  it('lets an admin who is not a participant revalidate', async () => {
    const { post } = revalidateApp({ sessionUser: OTHER_ADMIN })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({ valid: true })
  })

  it('forbids a signed-in stranger who is neither a participant nor an admin', async () => {
    const { post, store } = revalidateApp({ sessionUser: { ...TEST_USER, id: 'up202099997' } })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(403)
    expect(body).toEqual(FORBIDDEN_BODY)
    expect(store.get('offer-1')?.cycle?.status).toBe('PENDING')
  })

  it('answers 409 no-pending-cycle for an offer that was never claimed', async () => {
    const { post } = revalidateApp({ offers: [buildOffer()] })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'no-pending-cycle' })
  })

  it('answers 409 cycle-accepted once every participant accepted', async () => {
    const claimed = buildClaimedOffer()
    if (!claimed.cycle) throw new Error('a claimed offer has a cycle')
    claimed.cycle.status = 'ACCEPTED'
    const { post } = revalidateApp({ offers: [claimed] })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'cycle-accepted' })
  })

  it('answers 404 for an unknown offer', async () => {
    const { post } = revalidateApp()

    const { status, body } = await post('/v1/exchanges/missing/revalidate')

    expect(status).toBe(404)
    expect(body).toMatchObject({ code: 'not-found' })
  })

  it('invalidates the move when Sigarra confirms the creator no longer holds their class', async () => {
    const { post, store } = revalidateApp({
      sessionUser: CLAIMER,
      scheduleSync: {
        fetchEnrollments: async (userId) => (userId === TEST_USER.id ? [] : [FRESH_CLAIMER]),
      },
    })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      valid: false,
      conflicts: [],
      cycle: {
        status: 'CANCELLED',
        items: [
          {
            userId: TEST_USER.id,
            fromClassId: FROM_CLASS_ID,
            status: 'INVALID',
            statusReason: REVALIDATION_INVALID_REASON,
          },
          { userId: CLAIMER.id, status: 'CANCELLED', statusReason: REVALIDATION_CANCELLED_REASON },
        ],
      },
    })
    expect(store.get('offer-1')).toMatchObject({ status: 'CANCELLED' })
  })

  it('invalidates the move when Sigarra confirms the other participant no longer holds their class', async () => {
    const { post, store } = revalidateApp({
      scheduleSync: {
        fetchEnrollments: async (userId) => (userId === TEST_USER.id ? [FRESH_CREATOR] : []),
      },
    })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      valid: false,
      conflicts: [],
      cycle: {
        status: 'CANCELLED',
        items: [
          { userId: TEST_USER.id, status: 'CANCELLED', statusReason: REVALIDATION_CANCELLED_REASON },
          {
            userId: CLAIMER.id,
            fromClassId: TO_CLASS_ID,
            status: 'INVALID',
            statusReason: REVALIDATION_INVALID_REASON,
          },
        ],
      },
    })
    expect(store.get('offer-1')).toMatchObject({ status: 'CANCELLED' })
  })

  it('marks every stale move invalid in a multi-course swap, not only the first', async () => {
    const { post, store } = revalidateApp({
      offers: [directSwapOffer()],
      enrollments: DIRECT_ENROLLMENTS,
      classes: DIRECT_CLASSES,
      enrolledClassIds: DIRECT_ENROLLED_CLASS_IDS,
      scheduleSync: {
        fetchEnrollments: async (userId) =>
          userId === TEST_USER.id
            ? []
            : [
                { occurrenceId: 587177, occurrenceYear: 2025, className: 'X2' },
                {
                  occurrenceId: OTHER_OCCURRENCE_ID,
                  occurrenceYear: OTHER_OCCURRENCE_YEAR,
                  className: 'Y2',
                },
              ],
      },
    })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(200)
    expect(body).toMatchObject({ valid: false, conflicts: [], cycle: { status: 'CANCELLED' } })
    const items = (body as { cycle: { items: Array<{ userId: string; status: string; statusReason: string }> } }).cycle
      .items
    expect(items.map((item) => [item.userId, item.status])).toEqual([
      [TEST_USER.id, 'INVALID'],
      [TEST_USER.id, 'INVALID'],
      [CLAIMER.id, 'CANCELLED'],
      [CLAIMER.id, 'CANCELLED'],
    ])
    expect(
      items
        .filter((item) => item.status === 'INVALID')
        .every((item) => item.statusReason === REVALIDATION_INVALID_REASON),
    ).toBe(true)
    expect(store.get('offer-1')).toMatchObject({ status: 'CANCELLED' })
  })

  it('rejects revalidation when Sigarra is unavailable without exchange writes', async () => {
    const { post, store } = revalidateApp({
      scheduleSync: {
        fetchEnrollments: async () => {
          throw new Error('Sigarra is down')
        },
      },
    })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(503)
    expect(body).toMatchObject({ code: 'sigarra-unavailable' })
    expect(store.get('offer-1')).toMatchObject({
      status: 'MATCHED',
      cycle: { status: 'PENDING', lastValidatedAt: null, items: [{ status: 'PENDING' }, { status: 'PENDING' }] },
    })
  })

  it('rejects revalidation when a fresh Sigarra class is missing from the catalog without exchange writes', async () => {
    const { post, store } = revalidateApp({
      scheduleSync: {
        fetchEnrollments: async () => [{ occurrenceId: 999999, occurrenceYear: 2025, className: '2LEIC99' }],
      },
    })

    const { status, body } = await post(REVALIDATE_PATH)

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'schedule-classes-not-found' })
    expect(store.get('offer-1')).toMatchObject({
      status: 'MATCHED',
      cycle: { status: 'PENDING', lastValidatedAt: null, items: [{ status: 'PENDING' }, { status: 'PENDING' }] },
    })
  })

  it('revalidates only the swap the caller names', async () => {
    const { post, store } = revalidateApp()

    expect(await post(`${REVALIDATE_PATH}?cycleId=replaced-cycle`)).toMatchObject({
      status: 409,
      body: { code: 'claim-changed' },
    })
    expect(store.get('offer-1')?.cycle).toMatchObject({ status: 'PENDING', lastValidatedAt: null })
    expect((await post(`${REVALIDATE_PATH}?cycleId=cycle-offer-1`)).status).toBe(200)
  })

  it.each([
    ['?cycleId=cycle-offer-1', 'claim-changed'],
    ['', 'no-pending-cycle'],
  ])('answers a swap replaced during the timetable reads with query "%s" as %s', async (query, code) => {
    const { post, store } = revalidateApp({
      enrollments: {
        ...BASE_ENROLLMENTS,
        get [TEST_USER.id]() {
          const offer = store.get('offer-1')
          if (offer?.cycle) store.set(offer.id, { ...offer, cycle: { ...offer.cycle, id: 'replacement' } })
          return BASE_ENROLLMENTS[TEST_USER.id]
        },
      },
    })

    expect(await post(`${REVALIDATE_PATH}${query}`)).toMatchObject({ status: 409, body: { code } })
    expect(store.get('offer-1')?.cycle).toMatchObject({ id: 'replacement', status: 'PENDING', lastValidatedAt: null })
  })
})
