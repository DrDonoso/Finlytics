import type { LedgerView } from '../api/types'
import { useT } from '../i18n'
import InfoTip from './InfoTip'

interface Props {
  view: LedgerView
  onChange: (view: LedgerView) => void
}

export default function LedgerViewSwitch({ view, onChange }: Props) {
  const { t } = useT()
  return (
    <div className="ledger-view">
      <div className="ledger-view-switch" role="group" aria-label={t.transfers.view}>
        <button type="button" aria-pressed={view === 'spending'} onClick={() => onChange('spending')}>
          {t.transfers.spending}
        </button>
        <button type="button" aria-pressed={view === 'cashflow'} onClick={() => onChange('cashflow')}>
          {t.chartCashflow}
        </button>
      </div>
      <InfoTip text={t.transfers.explanation} label={t.transfers.view} />
    </div>
  )
}
