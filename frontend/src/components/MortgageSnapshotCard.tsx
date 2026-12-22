import { Link } from 'react-router'

import { useMortgageOverview, useMortgages } from '../api/queries'
import { useT, formatDate } from '../i18n'
import CardHeader from './CardHeader'
import { IconArrowRight } from './icons'
import QueryFailure from './QueryFailure'
import { errorMessage } from '../api/errors'

/** Dashboard snapshot: outstanding debt, progress and next instalment. */
export default function MortgageSnapshotCard() {
  const { t, lang, formatCurrency, formatPercent } = useT()
  const list = useMortgages()
  const firstId = list.data?.[0]?.id ?? null
  const overview = useMortgageOverview(firstId)

  if (list.error || overview.error) {
    return <QueryFailure message={errorMessage(list.error ?? overview.error, t)} retry={list.error ? list.refetch : overview.refetch} />
  }
  if (!overview.data) return null
  const data = overview.data

  return (
    <div className="card mortgage-snapshot">
      <CardHeader
        title={t.mortgageCardTitle}
        action={<Link to="/mortgage" className="card-link">{t.mortgageCardViewDetail} <IconArrowRight size={15} /></Link>}
      />
      <div className="mortgage-snapshot__body">
        <div className="mortgage-snapshot__main">
          <div className="inv-snapshot-total">
            <span className="mortgage-snapshot__value private num">{formatCurrency(data.outstanding_balance)}</span>
            <span className="mortgage-snapshot__label">{t.mortgageKpiOutstanding}</span>
          </div>
          <div
            className="mortgage-progress"
            role="progressbar"
            aria-label={t.mortgageKpiAmortized}
            aria-valuenow={data.progress_pct}
            aria-valuetext={formatPercent(data.progress_pct)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="mortgage-progress__fill"
              style={{ width: `${Math.min(data.progress_pct, 100)}%` }}
            />
          </div>
          <span className="mortgage-snapshot__sub">
            {t.dashboardPaid(formatPercent(data.progress_pct))} · {data.months_remaining} {t.mortgageMonthsShort} {t.mortgageRemainingSuffix}
          </span>
        </div>
        <div className="mortgage-snapshot__side">
          <div>
            <span className="mortgage-snapshot__label">{data.next_payment_date ? `${t.dashboardNextPayment} · ${formatDate(data.next_payment_date, lang)}` : t.mortgageKpiPayment}</span>
            <span className="mortgage-snapshot__side-value private num">{formatCurrency(data.current_payment)}</span>
          </div>
          <div>
            <span className="mortgage-snapshot__label">{t.mortgageKpiEndDate}</span>
            <span className="mortgage-snapshot__side-value">
              {data.end_date ? formatDate(data.end_date, lang) : '—'}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
