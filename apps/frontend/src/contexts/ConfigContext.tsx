import { createContext } from 'react'
import type { ActiveTerm } from '@/@types'

export type ConfigContextContent = {
  /** `{ year, semester }` served by the backend, or null while it loads / on error. */
  activeTerm: ActiveTerm | null
  isConfigLoading: boolean
  configError: Error | null
  retryConfig: () => Promise<unknown>
}

const ConfigContext = createContext<ConfigContextContent>({
  activeTerm: null,
  isConfigLoading: true,
  configError: null,
  retryConfig: () => Promise.resolve(),
})

export default ConfigContext
