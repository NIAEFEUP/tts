type Props = {
  message: string
  /** Re-runs the failed request, e.g. SWR's `mutate`. */
  onRetry: () => unknown
  /** True while the retry is in flight: the button is disabled and says so. */
  retrying: boolean
}

/**
 * Error banner with a retry action, shared by the admin views whose request failed.
 */
export const AdminErrorBanner = ({ message, onRetry, retrying }: Props) => (
  <div className="flex items-center justify-between gap-3 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
    <span>{message}</span>
    <button
      className="underline disabled:cursor-not-allowed disabled:opacity-60"
      // Called without arguments: passing `onRetry` directly would hand SWR's `mutate` the click event as data
      onClick={() => void onRetry()}
      disabled={retrying}
    >
      {retrying ? 'A tentar…' : 'Tentar novamente'}
    </button>
  </div>
)
