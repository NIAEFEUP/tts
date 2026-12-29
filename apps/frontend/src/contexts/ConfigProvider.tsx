import { useEffect } from 'react'
import useSWR from 'swr'
import ConfigContext from './ConfigContext'
import configService from '../api/services/configService'
import { CURRENT_VISIT_KEY, parseStoredVisit, visitMarkerTerm } from '../api/currentVisit'
import type { AppConfig } from '../api/services/configService'

type Props = {
  children: React.JSX.Element
}

/** Fetches the backend active term once and provides it to the app below. */
const ConfigProvider = ({ children }: Props) => {
  const { data, error, isLoading, mutate } = useSWR<AppConfig, Error>('v1/config', configService.getConfig, {
    revalidateOnFocus: true,
    revalidateOnReconnect: true,
    shouldRetryOnError: false,
  })

  // Another tab saves the active term by updating the visit marker. Apply it
  // right away and revalidate so this tab cannot keep writing picks for the old term.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== CURRENT_VISIT_KEY) return

      const term = visitMarkerTerm(parseStoredVisit(event.newValue))
      if (term) void mutate({ activeTerm: term }, { revalidate: true })
    }

    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [mutate])

  return (
    <ConfigContext.Provider
      value={{
        activeTerm: data?.activeTerm ?? null,
        isConfigLoading: isLoading || (data === undefined && !error),
        configError: error ?? null,
        retryConfig: () => mutate(),
      }}
    >
      {children}
    </ConfigContext.Provider>
  )
}

export default ConfigProvider
