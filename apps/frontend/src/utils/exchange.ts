import type { CreateRequestData, Student } from '../@types'

const exchangeIsValid = (exchange: Array<CreateRequestData>) => {
  for (const request of exchange) {
    if (!request.classNameRequesterGoesFrom || !request.classNameRequesterGoesTo) return false
  }

  return true
}

const isDirectExchange = (exchanges: Array<CreateRequestData>) => {
  return exchanges.some((exchange) => exchange.other_student)
}

/** A direct swap needs the other student to be in a known class other than the issuer's. */
export const filterExchangeableStudents = (students: Student[], issuerClassName: string | null) => {
  if (!issuerClassName) return []
  return students.filter((student) => student.classInfo !== undefined && student.classInfo.name !== issuerClassName)
}

export enum DirectExchangePendingMotive {
  USER_DID_NOT_ACCEPT = 1,
  OTHERS_DID_NOT_ACCEPT = 2,
  ACCEPTED = 3,
}

export enum AdminRequestType {
  DIRECT_EXCHANGE = 'direct_exchange',
  URGENT_EXCHANGE = 'urgent_exchange',
  ENROLLMENT = 'enrollment',
}

const exchangeUtils = {
  exchangeIsValid,
  isDirectExchange,
}

export default exchangeUtils
