import useSWR from 'swr'
import ConfigContext from './ConfigContext'
import configService from '../api/services/configService'
import type { AppConfig } from '../api/services/configService'

type Props = {
  children: React.JSX.Element
}

/** Fetches the backend active term once and provides it to the app below. */
const ConfigProvider = ({ children }: Props) => {
  const { data, error, isLoading, mutate } = useSWR<AppConfig, Error>('v1/config', configService.getConfig, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  })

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
