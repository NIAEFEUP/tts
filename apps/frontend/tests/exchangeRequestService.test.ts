import { afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test'

import type { CreateRequestData } from '../src/@types'

mock.module('../src/api/client', () => ({ client: {} }))

type ExchangeRequestService = (typeof import('../src/api/services/exchangeRequestService'))['default']
type ExchangeService = (typeof import('../src/api/services/exchangeService'))['default']

let exchangeRequestService: ExchangeRequestService
let exchangeService: ExchangeService
let restoreCreateExchange: (() => void) | undefined

beforeAll(async () => {
  ;({ default: exchangeRequestService } = await import('../src/api/services/exchangeRequestService'))
  ;({ default: exchangeService } = await import('../src/api/services/exchangeService'))
})

afterEach(() => {
  restoreCreateExchange?.()
  restoreCreateExchange = undefined
})

const request = (overrides: Partial<CreateRequestData> = {}): CreateRequestData => ({
  occurrenceId: 10,
  occurrenceYear: 2026,
  courseUnitName: 'Unidade Curricular',
  courseUnitAcronym: 'UC',
  fromClassId: 1,
  toClassId: 2,
  classNameRequesterGoesFrom: 'Turma A',
  classNameRequesterGoesTo: 'Turma B',
  ...overrides,
})

const requests = (entry = request()) => new Map([[1, entry]])

const mockCreateExchange = () => {
  const createExchange = spyOn(exchangeService, 'createExchange').mockResolvedValue({} as never)
  restoreCreateExchange = () => createExchange.mockRestore()
  return createExchange
}

describe('exchangeRequestService.submitExchangeRequest', () => {
  it('rejects an urgent message that is only whitespace', async () => {
    const createExchangeMock = mockCreateExchange()

    await expect(exchangeRequestService.submitExchangeRequest(requests(), '   ')).rejects.toThrow(
      'Tens de especificar um motivo!',
    )
    expect(createExchangeMock).not.toHaveBeenCalled()
  })

  it('sends an urgent request with the trimmed message', async () => {
    const createExchangeMock = mockCreateExchange()

    await exchangeRequestService.submitExchangeRequest(requests(), '  Preciso de trocar de turma  ')

    expect(createExchangeMock).toHaveBeenCalledTimes(1)
    expect(createExchangeMock.mock.calls[0][0]).toEqual({
      type: 'URGENT',
      message: 'Preciso de trocar de turma',
      items: [{ occurrenceId: 10, occurrenceYear: 2026, fromClassId: 1, toClassId: 2 }],
    })
    expect(createExchangeMock.mock.calls[0][1]).toEqual({ replace: false })
  })

  it('sends a marketplace request when no urgent message is given', async () => {
    const createExchangeMock = mockCreateExchange()

    await exchangeRequestService.submitExchangeRequest(requests(), '', true)

    expect(createExchangeMock).toHaveBeenCalledTimes(1)
    expect(createExchangeMock.mock.calls[0][0]).toEqual({
      type: 'MARKETPLACE',
      items: [{ occurrenceId: 10, occurrenceYear: 2026, fromClassId: 1, toClassId: 2 }],
    })
    expect(createExchangeMock.mock.calls[0][1]).toEqual({ replace: true })
  })
})
