import { describe, expect, it } from 'bun:test'

import {
  REVALIDATION_CANCELLED_REASON,
  REVALIDATION_INVALID_REASON,
} from '@/application/use-cases/exchange/revalidate-cycle'
import type { ClassSlot, ClassWithSlots } from '@/domain/ports/class.repository'
import type { StudentEnrollment } from '@/domain/ports/enrollment.repository'
import { TEST_USER } from '../support/auth-test-utils'
import { registerCatalogAuthGuard } from '../support/catalog-test-utils'
import {
  CLAIMER,
  FROM_CLASS_ID,
  OTHER_ADMIN,
  REVALIDATED_AT,
  TO_CLASS_ID,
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

function revalidateApp(options: ExchangesAppOptions = {}) {
  return createExchangesApp({
    offers: [buildClaimedOffer()],
    enrollments: BASE_ENROLLMENTS,
    classes: JOINED_CLASSES,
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
