import { client } from '@/api/client'
import { edenErrorMessage } from '@/api/errors'
import type { ActiveTerm } from '@/@types'

export type CatalogCoverage = {
  year: number
  semester: 1 | 2
  courses: number
  occurrences: number
  classesSynced: number
}

export type AppConfig = {
  activeTerm: ActiveTerm
}

export type AdminActiveTermStatus = AppConfig & {
  catalog: CatalogCoverage
}

export type TermScheduleCheckResult = ActiveTerm & {
  total: number
  withSchedule: number
  withoutSchedule: number
  failed: number
}

/** Public runtime config: `GET /v1/config`. */
const getConfig = async (): Promise<AppConfig> => {
  const { data, error } = await client.v1.config.get()
  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar a configuração da aplicação.'))
  return data
}

/** Active term plus catalog coverage: `GET /v1/admin/config/term`. */
const getAdminTerm = async (preview?: ActiveTerm): Promise<AdminActiveTermStatus> => {
  const { data, error } = await client.v1.admin.config.term.get({ query: preview ?? {} })
  if (error) throw new Error(edenErrorMessage(error, 'Erro ao carregar o semestre ativo.'))
  return data
}

/** Sets the active term: `PUT /v1/admin/config/term`. */
const setAdminTerm = async (term: ActiveTerm): Promise<AppConfig> => {
  const { data, error } = await client.v1.admin.config.term.put(term)
  if (error) throw new Error(edenErrorMessage(error, 'Erro ao alterar o semestre ativo.'))
  return data
}

/** Checks whether the term's occurrences have published Sigarra schedules (admin only). */
const checkTermSchedules = async (term: ActiveTerm): Promise<TermScheduleCheckResult> => {
  const { data, error } = await client.v1.admin.config.term.schedules.check.post(term)
  if (error)
    throw new Error(
      edenErrorMessage(error, 'Erro ao verificar os horários no Sigarra.', {
        'schedule-check-unavailable': 'A conta de serviço do Sigarra não está configurada no servidor.',
      }),
    )
  return data
}

const configService = { getConfig, getAdminTerm, setAdminTerm, checkTermSchedules }

export default configService
