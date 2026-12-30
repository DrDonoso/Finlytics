import { useAppVersion } from '../api/queries'
import { useT } from '../i18n'

/** The sidebar opens the history; inside the dialog the status is visible without hovering. */
export function VersionLabel({ onOpen }: { onOpen?: () => void }) {
  const { t } = useT()
  const { data, isFetching, isError, isPaused } = useAppVersion({ poll: !!onOpen })
  const installed = data ? data.image_tag ?? t.versionLocal(data.version) : isFetching ? '…' : '—'
  const label = `${t.aboutVersion} ${installed}`
  const state = isFetching ? 'checking'
    : isError || isPaused ? 'unknown'
    : data?.update_status ?? 'unknown'
  const status = {
    checking: t.versionChecking,
    current: t.versionCurrent,
    available: data?.latest_version ? t.versionAvailable(data.latest_version) : t.versionUnknown,
    local: t.versionNotCompared,
    unknown: t.versionUnknown,
  }[state]
  const dot = <span className="wn-version-dot" data-state={state} aria-hidden="true" />

  if (!onOpen) {
    return <p className="wn-version" role="status">{dot}<span>{label} · {status}</span></p>
  }

  const hint = `${status} · ${t.whatsNewOpen}`
  return (
    <button
      type="button"
      className="sidebar-whats-new"
      aria-label={`${label} · ${hint}`}
      aria-haspopup="dialog"
      title={hint}
      onClick={onOpen}
    >
      {dot}
      <span>{label}</span>
    </button>
  )
}
