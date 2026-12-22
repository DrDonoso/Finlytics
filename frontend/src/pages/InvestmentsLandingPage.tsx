import { Link } from 'react-router'
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts'
import { useCombinedOverview } from '../api/queries'
import { errorMessage } from '../api/errors'
import { getPluginLogo, pluginInitial } from '../investments/registry'
import { assetClassLabel } from '../investments/assetClass'
import { useT } from '../i18n'
import { IconLoading, IconChartBar, IconChevronRight, IconAlert } from '../components/icons'
import Money, { Percent } from '../components/Money'
import CardHeader from '../components/CardHeader'
import QueryFailure from '../components/QueryFailure'
import { IS_DEMO } from '../demo/config'

const ASSET_COLORS: Record<string, string> = {
  equity: '#3167ad', fixed_income: '#168579', espp_stock: '#c28128', cash: '#798ba2', other: '#8161ba',
}

function gainClass(value: number | null) {
  if (value == null) return ''
  return value >= 0 ? 'inv-pnl--pos' : 'inv-pnl--neg'
}

export default function InvestmentsLandingPage() {
  const { t, formatCurrency } = useT()
  const query = useCombinedOverview()
  const overview = query.data
  const assets = overview?.by_asset_class.map(item => ({
    id: item.asset_class, name: assetClassLabel(item.asset_class, t),
    value: item.value_eur, color: ASSET_COLORS[item.asset_class] ?? ASSET_COLORS.other,
  })) ?? []
  const translatedCosts = overview?.providers.some(provider => provider.cost_basis_at_current_fx)
  return (
    <main className="dashboard">
      <div className="page-heading">
        <h1>{t.invCombinedTitle}</h1>
        {!IS_DEMO && !!overview?.providers.length && (
          <Link to="/settings/connectors" className="btn-secondary">{t.investmentsManageConnectors}</Link>
        )}
      </div>
      {query.isPending ? (
        <div className="card state-box"><IconLoading size={18} />{t.loading}</div>
      ) : query.error ? (
        <QueryFailure message={errorMessage(query.error, t)} retry={query.refetch} />
      ) : !overview?.providers.length ? (
        <div className="card investments-empty">
          <IconChartBar size={28} />
          <p>{t.invLandingEmpty}</p>
          {!IS_DEMO && <Link to="/settings/connectors" className="btn-primary">{t.investmentsManageConnectors}</Link>}
        </div>
      ) : (
        <>
          {overview.partial && (
            <div className="inv-partial-banner" role="status"><IconAlert size={16} /><span>{t.invPartialTotal}</span></div>
          )}
          <div className="inv-kpi-strip">
            <div className="inv-kpi-card">
              <div className="inv-kpi-card__label">{t.invCombinedTotalValue}</div>
              <Money className="inv-kpi-card__value" value={overview.total_value_eur} />
            </div>
            <div className="inv-kpi-card">
              <div className="inv-kpi-card__label">{overview.providers.some(p => p.id === 'fidelity-espp') ? t.invCostBasis : t.invSummaryAportaciones}</div>
              <Money className="inv-kpi-card__value" value={overview.total_invested_eur} />
            </div>
            <div className="inv-kpi-card">
              <div className="inv-kpi-card__label">{t.invCombinedTotalGain}</div>
              <div className={`inv-kpi-card__value ${gainClass(overview.total_gain_loss_eur)}`}>
                <Money value={overview.total_gain_loss_eur} signed />
              </div>
              <Percent className="inv-kpi-card__sub" value={overview.total_gain_loss_pct} signed />
            </div>
          </div>
          {translatedCosts && <p className="fid-currency-note">{t.invFidelityFxNote}</p>}
          <section aria-label={t.invCombinedByProvider} className="inv-provider-cards">
            {overview.providers.map(provider => {
              const logo = getPluginLogo(provider.id)
              return (
                <Link key={provider.id} to={provider.route} className="card inv-provider-card">
                  <div className="inv-provider-card__header">
                    {logo ? <img src={logo} alt="" className="plugin-logo" /> : (
                      <span className="plugin-logo-fallback" aria-hidden="true">{pluginInitial(provider.name)}</span>
                    )}
                    {provider.name}
                    {!overview.partial && provider.value_eur != null && overview.total_value_eur > 0 && (
                      <Percent className="provider-share" value={provider.value_eur / overview.total_value_eur} unit="fraction" />
                    )}
                  </div>
                  <Money className="inv-provider-card__value" value={provider.value_eur} fallback={t.dashboardNetWorthUnavailable} />
                  <div className={gainClass(provider.gain_loss_eur)}>
                    <Money value={provider.gain_loss_eur} signed />
                    {provider.gain_loss_pct != null && <> (<Percent value={provider.gain_loss_pct} signed />)</>}
                    {provider.cost_basis_at_current_fx && ` · ${t.fxToday}`}
                  </div>
                  <span className="inv-provider-card__cta">{t.invProviderCta} <IconChevronRight size={15} /></span>
                </Link>
              )
            })}
          </section>
          <div className="card asset-allocation">
            <CardHeader title={t.invCombinedByAssetClass} />
            {assets.length === 0 ? <p>{t.noDataPeriod}</p> : (
              <div className="cat-chart-layout">
                <div className="cat-donut-wrap">
                  <ResponsiveContainer width="100%" height={220}>
                    <PieChart>
                      <Pie data={assets} dataKey="value" nameKey="name" innerRadius={72} outerRadius={100} paddingAngle={2}>
                        {assets.map(item => <Cell key={item.id} fill={item.color} stroke="var(--surface)" />)}
                      </Pie>
                      <Tooltip formatter={value => formatCurrency(Number(value))} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="cat-donut-center"><Money value={overview.total_value_eur} className="cat-donut-total" /></div>
                </div>
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scroll the allocation columns by keyboard */}
                <section className="cat-table-wrap" tabIndex={0} aria-label={t.invCombinedByAssetClass}>
                  <table className="cat-table">
                    <thead><tr>
                      <th className="cat-th-name">{t.invColClass}</th>
                      <th className="cat-th-num">{t.invColValue}</th>
                      <th className="cat-th-num">{t.invColWeight}</th>
                    </tr></thead>
                    <tbody>
                      {assets.map(item => (
                        <tr key={item.id}>
                          <td><div className="cat-td-name-inner"><span className="cat-swatch" style={{ background: item.color }} />{item.name}</div></td>
                          <td className="cat-td-num"><Money value={item.value} /></td>
                          <td className="cat-td-num cat-td-weight">
                            <Percent value={overview.total_value_eur > 0 ? item.value / overview.total_value_eur : null} unit="fraction" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </div>
            )}
          </div>
        </>
      )}
    </main>
  )
}
