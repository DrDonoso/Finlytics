import type { ReactNode } from 'react'
import { Link } from 'react-router'
import {
  useAccounts, useByAccount, useByMonth, useCombinedOverview, useMortgageNetWorth,
  useOverview, useOverviewMonths, useStatementReminder,
} from '../api/queries'
import { errorMessage } from '../api/errors'
import type { MonthSummary } from '../api/types'
import CardHeader from '../components/CardHeader'
import ImportLauncher from '../components/ImportLauncher'
import InfoTip from '../components/InfoTip'
import InvestmentSnapshotCard from '../components/InvestmentSnapshotCard'
import KpiCards from '../components/KpiCards'
import Modelo720Banner from '../components/Modelo720Banner'
import MortgageSnapshotCard from '../components/MortgageSnapshotCard'
import Money, { Percent, Private } from '../components/Money'
import QueryFailure from '../components/QueryFailure'
import { IconAlert, IconArrowRight, IconBank, IconCard, IconLoading, IconPiggy } from '../components/icons'
import { useNotifications } from '../contexts/NotificationsContext'
import { IS_DEMO } from '../demo/config'
import { useToday } from '../hooks/useToday'
import { useT } from '../i18n'
import { closedPeriod, formatMonth, monthRange } from '../utils'
import { previousCalendarMonth, savingsRate } from '../utils/comparison'
import { isoDate } from '../utils/dates'

function MonthlyNet({ data, start }: { data: MonthSummary[]; start: string }) {
  const { locale, t, formatCompactCurrency } = useT()
  const [year, month] = start.split('-').map(Number)
  const maximum = Math.max(1, ...data.map(item => Math.abs(item.net)))
  const monthName = new Intl.DateTimeFormat(locale, { month: 'short' })
  return (
    <div className="net-chart">
      {Array.from({ length: 6 }, (_, offset) => {
        const date = new Date(year, month + offset - 1, 1)
        const key = isoDate(date).slice(0, 7)
        const row = data.find(item => item.month === key)
        const range = monthRange(key)
        return (
          <div className="net-column" key={key}>
            {row ? (
              <Link to={`/finances?from=${range.from}&to=${range.to}`} className={`net-bar${row.net < 0 ? ' negative' : ''}`}>
                <span className="sr-only">{formatMonth(key, locale)}</span>
                <span className="net-mark" style={{ height: `${Math.abs(row.net) / maximum * 38}%` }}>
                  <Money value={row.net} signed className="net-exact" />
                  <Private className="net-compact">{formatCompactCurrency(row.net)}</Private>
                </span>
              </Link>
            ) : <span className="net-gap"><span className="sr-only">{t.dashboardMissingMonth}</span>—</span>}
            <span>{monthName.format(date)}</span>
          </div>
        )
      })}
    </div>
  )
}

export default function Dashboard({ importAction }: { importAction?: ReactNode }) {
  const { t, locale } = useT()
  const today = useToday()
  const { notifications } = useNotifications()
  const accounts = useAccounts()
  const overview = useOverview({ view: 'spending' })
  const investments = useCombinedOverview()
  const balances = useByAccount()
  const spending = useByAccount({ view: 'spending' })
  const months = useOverviewMonths()
  const reminder = useStatementReminder()
  const mortgage = useMortgageNetWorth()
  const history = months.data?.months ?? []
  const period = closedPeriod(history, today)
  const latest = period.to.slice(0, 7)
  const currentRange = { ...monthRange(latest), view: 'spending' as const }
  const previousRange = previousCalendarMonth(currentRange.from)
  const prior = previousRange?.from.slice(0, 7)
  const hasMonth = history.includes(latest)
  const hasPrior = !!prior && history.includes(prior)
  const current = useOverview(currentRange, { enabled: hasMonth })
  const trend = useByMonth({ ...period, view: 'spending' }, { enabled: hasMonth })
  const count = history.length
  const average = overview.data && count ? overview.data.net / count : null
  const rate = overview.data ? savingsRate(overview.data) : null
  const firstUse = !IS_DEMO && accounts.isSuccess && !accounts.data.length
  const accountNames = new Map(accounts.data?.map(account => [account.name, account]))
  const pending = reminder.data
  const pendingMonth = pending?.year != null && pending.month != null
    ? formatMonth(`${pending.year}-${String(pending.month).padStart(2, '0')}`, locale) : null

  const balance = balances.data?.reduce((sum, row) => sum + row.net, 0)
  const portfolio = investments.isError ? null : investments.data?.total_value_eur
  const equity = mortgage.isError ? null : mortgage.data?.net_contribution
  const ready = balance != null && !balances.isError && !investments.isPending && !mortgage.isPending
  const espp = notifications.find(n => n.source === 'espp')
  const esppPeriod = typeof espp?.title_args.period === 'string' ? espp.title_args.period : null
  const incompleteHistory = hasMonth && (latest !== isoDate(new Date(today.getFullYear(), today.getMonth(), 0)).slice(0, 7)
    || !hasPrior || (trend.data && trend.data.length < 6))

  return (
    <main className="dashboard home-page">
      <div className="page-heading">
        <div>
          <h1>{t.navHome}</h1>
          <p>{new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(today)}</p>
        </div>
        {!firstUse && (importAction ?? <ImportLauncher />)}
      </div>
      {firstUse && (
        <div className="card onboarding">
          <CardHeader title={t.dashboardAccountsEmpty} />
          <p>{t.importFileHelp}</p>
          <div className="dashboard-header-actions">
            <ImportLauncher label={t.dashboardFirstImport} />
            <Link className="btn-secondary" to="/settings/accounts?create=1">{t.dashboardCreateAccount}</Link>
          </div>
        </div>
      )}
      {!IS_DEMO && espp && (
        <div className="espp-reminder-banner" role="alert">
          <span className="espp-reminder-banner__text"><IconAlert size={16} /> {t.esppReminderBanner(esppPeriod)}</span>
          <Link to="/investments/fidelity-espp?import=1" className="espp-reminder-banner__link">{t.esppReminderAction}</Link>
        </div>
      )}
      <Modelo720Banner showLink />
      <div className="home-grid">
        <div className="card dashboard-kpi-hero">
          <CardHeader title={t.dashboardKpiTotalNet} />
          <div className="inv-kpi-card__value">
            <Money value={ready ? balance + (portfolio ?? 0) + (equity ?? 0) : null} />
          </div>
          {ready && (
            <dl className="dashboard-kpi-breakdown">
              <div><dt>{t.dashboardNetWorthAccounts}</dt><dd><Money value={balance} /></dd></div>
              <div>
                <dt>{t.dashboardNetWorthInvestments}</dt>
                <dd>{portfolio == null ? <span className="dashboard-kpi-breakdown__missing">{t.dashboardNetWorthUnavailable}</span> : <Money value={portfolio} />}</dd>
              </div>
              {(mortgage.isError || !!mortgage.data?.count) && (
                <div>
                  <dt>{t.dashboardNetWorthMortgage}</dt>
                  <dd>{equity == null ? <span className="dashboard-kpi-breakdown__missing">{t.dashboardNetWorthUnavailable}</span> : <Money value={equity} />}</dd>
                </div>
              )}
            </dl>
          )}
          {ready && (investments.isError || investments.data?.partial) && (
            <div role="status" className="dashboard-kpi-hero__notice">
              <IconAlert size={16} />{investments.isError ? t.dashboardNetWorthPartial : t.dashboardNetWorthPartialInvestments}
            </div>
          )}
          {ready && mortgage.isError && (
            <div role="status" className="dashboard-kpi-hero__notice"><IconAlert size={16} />{t.dashboardNetWorthPartialMortgage}</div>
          )}
        </div>
        {months.error || current.error ? (
          <QueryFailure message={t.statementSummaryError} retry={months.error ? months.refetch : current.refetch} />
        ) : hasMonth && current.data ? (
          <KpiCards overview={current.data} params={currentRange} hasPrevious={hasPrior}
            action={<Link className="card-link" to={`/finances?from=${currentRange.from}&to=${currentRange.to}`}>{t.viewFinances} <IconArrowRight size={15} /></Link>} />
        ) : (
          <div className="card state-box">{months.isPending || hasMonth ? t.loading : t.dashboardNoClosedMonth}</div>
        )}

        <div className="card dashboard-accounts-card">
          <CardHeader title={t.dashboardAccountsTitle} action={
            <Link className="card-link" to="/transactions">{t.btnViewTransactions} <IconArrowRight size={15} /></Link>
          } />
          {accounts.isPending || balances.isPending || spending.isPending ? (
            <div className="state-box"><IconLoading size={18} />{t.loading}</div>
          ) : accounts.error || balances.error || spending.error ? (
            <QueryFailure message={errorMessage(accounts.error ?? balances.error ?? spending.error, t)}
              retry={accounts.error ? accounts.refetch : balances.error ? balances.refetch : spending.refetch} />
          ) : balances.data.length ? (
            <table className="dashboard-accounts-table">
              <thead><tr>
                <th>{t.dashboardAccountsAccount}</th>
                <th>{t.dashboardAccountsAvgMonthlyExpense}</th>
                <th>{t.dashboardAccountsNet}</th>
              </tr></thead>
              <tbody>
                {balances.data.map(row => {
                  const account = accountNames.get(row.account)
                  const expense = spending.data.find(item => item.account === row.account)?.expense
                  const Icon = account?.type === 'savings' ? IconPiggy : account?.type === 'credit' || account?.type === 'card' ? IconCard : IconBank
                  return (
                    <tr key={account?.id ?? row.account}>
                      <td className="account-cell">
                        <div className="account-identity">
                          <span className="account-symbol"><Icon size={18} /></span>
                          <div>
                            {account ? <Link to={`/finances?account_id=${account.id}&view=cashflow`}>{row.account}</Link> : row.account}
                            {account?.account_number_masked && <small>{account.account_number_masked}</small>}
                          </div>
                          {account && pendingMonth && pending?.missing_account_ids.includes(account.id) && (
                            <InfoTip label={t.dashboardStatementMissingLabel} text={t.dashboardStatementMissingTooltip(pendingMonth)}><IconAlert size={16} /></InfoTip>
                          )}
                        </div>
                      </td>
                      <td className="account-average">
                        <span aria-hidden="true">{t.dashboardAccountsAvgMonthlyExpense}</span>
                        <Money value={count && !months.error && expense != null ? expense / count : null} currency={row.currency} />
                      </td>
                      <td className="account-net"><Money value={row.net} currency={row.currency} className={row.net < 0 ? 'expense' : ''} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <p>{t.dashboardAccountsEmpty}</p>
          )}
        </div>

        <div className="card trend-card">
          <CardHeader title={t.dashboardMonthlyTrend} action={
            <Link className="card-link" to={`/analytics?from=${period.from}&to=${period.to}`}>{t.navAnalytics} <IconArrowRight size={15} /></Link>
          } />
          {trend.error || months.error ? (
            <QueryFailure message={t.statementSummaryError} retry={months.error ? months.refetch : trend.refetch} />
          ) : hasMonth && trend.data ? (
            <MonthlyNet data={trend.data} start={period.from} />
          ) : <p>{months.isPending || hasMonth ? t.loading : t.dashboardNoClosedMonth}</p>}
          {incompleteHistory && <p className="coverage-note">{t.dashboardCoverage}</p>}
          {overview.error ? <QueryFailure message={t.statementSummaryError} retry={overview.refetch} /> : count > 0 && (
            <div className="trend-stats">
              <span>{t.dashboardMonthsTracked(count)}</span>
              <span>{t.averageNetShort} <Money value={average} signed />{t.dashboardPerMonthSuffix}<InfoTip text={t.dashboardKpiAverageMonthlyNetInfo} label={t.dashboardKpiAverageMonthlyNet} /></span>
              <span>{t.savingsShort} <Percent value={rate} /><InfoTip text={t.dashboardKpiSavingsRateInfo} label={t.dashboardKpiSavingsRate} /></span>
            </div>
          )}
        </div>
        <InvestmentSnapshotCard />
        <MortgageSnapshotCard />
      </div>
    </main>
  )
}
