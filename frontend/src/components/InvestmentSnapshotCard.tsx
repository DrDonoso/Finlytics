import { Link } from 'react-router'
import { errorMessage } from '../api/errors'
import { useCombinedOverview } from '../api/queries'
import { getPluginLogo, pluginInitial } from '../investments/registry'
import { useT } from '../i18n'
import { IconAlert, IconLoading, IconArrowRight } from './icons'
import Money, { Percent } from './Money'
import CardHeader from './CardHeader'
import QueryFailure from './QueryFailure'

export default function InvestmentSnapshotCard() {
  const { t } = useT()
  const overviewQuery = useCombinedOverview()
  const loading = overviewQuery.isPending
  const error = overviewQuery.error
  const data = overviewQuery.data ?? null

  return (
    <div className="card inv-snapshot-card">
      <CardHeader
        title={t.invSnapshotTitle}
        action={<Link to="/investments" className="card-link">{t.invSnapshotGoTo} <IconArrowRight size={15} /></Link>}
      />

      {loading ? (
        <div className="state-box">
          <IconLoading size={18} />
          <span>{t.loading}</span>
        </div>
      ) : error ? (
        <QueryFailure message={errorMessage(error, t)} retry={overviewQuery.refetch} />
      ) : data && data.providers.length > 0 ? (
        <div className="inv-snapshot-body">
          <div className="inv-snapshot-total">
            <Money className="inv-snapshot-total-value" value={data.total_value_eur} />
            {!data.partial && data.total_gain_loss_pct != null && (
              <span className={`period-delta ${data.total_gain_loss_pct >= 0 ? 'increase' : 'decrease'}`}>
                <Percent value={data.total_gain_loss_pct} signed />
                {data.providers.some(p => p.cost_basis_at_current_fx) && ` · ${t.fxToday}`}
              </span>
            )}
          </div>
          {!data.partial && data.total_value_eur > 0 && (
            <div className="allocation-track" aria-hidden="true">
              {data.providers.map(p => p.value_eur != null && p.value_eur > 0 && (
                <span key={p.id} style={{ flex: p.value_eur }} />
              ))}
            </div>
          )}
          {data.partial && (
            <p className="inv-snapshot-partial">
              <IconAlert size={13} />
              <span>{t.dashboardNetWorthPartialInvestments}</span>
            </p>
          )}
          <div className="inv-snapshot-providers">
            {data.providers.map(p => (
              <Link key={p.id} to={p.route} className="inv-snapshot-provider">
                {getPluginLogo(p.id) ? (
                  <img src={getPluginLogo(p.id) ?? ''} alt="" className="plugin-logo inv-snapshot-provider-logo" />
                ) : (
                  <span className="plugin-logo-fallback inv-snapshot-provider-logo" aria-hidden="true">{pluginInitial(p.name)}</span>
                )}
                <span className="inv-snapshot-provider-name">{p.name}</span>
                {!data.partial && p.value_eur != null && data.total_value_eur > 0 && (
                  <Percent className="provider-share" value={p.value_eur / data.total_value_eur} unit="fraction" />
                )}
                <Money className="inv-snapshot-provider-value" value={p.value_eur} />
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <div className="state-box">
          <span>{t.invSnapshotNoConnections}</span>
          <Link to="/investments" className="btn-secondary inv-snapshot-cta">
            {t.invSnapshotGoTo} <IconArrowRight size={15} />
          </Link>
        </div>
      )}
    </div>
  )
}
