import { useMemo } from 'react'
import type { SummaryParams } from '../api/types'
import {
  useAccounts, useCategories, useTags,
  useByDay, useByMonth, useByAccount, useCashflow, useOverviewMonths,
} from '../api/queries'
import { errorMessage } from '../api/errors'
import GlobalFilterBar from '../components/GlobalFilterBar'
import FinanceNav from '../components/FinanceNav'
import LedgerViewSwitch from '../components/LedgerViewSwitch'
import QueryFailure from '../components/QueryFailure'
import SpendingOverTime from '../components/SpendingOverTime'
import SpendingByAccount from '../components/SpendingByAccount'
import CashflowSankey from '../components/CashflowSankey'
import { ledgerLabels, useT } from '../i18n'
import { closedPeriod, presetRange, type DateRange } from '../utils'
import { useToday } from '../hooks/useToday'
import { isoDate } from '../utils/dates'
import { useUrlFilters } from '../hooks/useUrlFilters'

export default function AnalyticsPage() {
  const { t } = useT()
  const months = useOverviewMonths()
  const today = useToday()
  const history = months.data?.months ?? []
  const current = isoDate(today).slice(0, 7)
  const currentOnly = history.includes(current) && !history.some(month => month < current)
  return (
    <main className="dashboard analytics-page">
      <h1 className="tx-page-title">{t.analyticsTitle}</h1>
      {months.isPending ? <div role="status" className="state-box">{t.loading}</div> : (
        <>
          {months.error && <QueryFailure message={errorMessage(months.error, t)} retry={months.refetch} />}
          <Trends initial={currentOnly ? presetRange('thisMonth', today) : closedPeriod(history, today)} />
        </>
      )}
    </main>
  )
}

function Trends({ initial }: { initial: DateRange }) {
  const { t } = useT()
  const { filters, setFilters, defaults } = useUrlFilters(() => initial, 'spending')
  const labels = ledgerLabels(t, filters.view)

  const EMPTY: never[] = useMemo(() => [], [])
  const accounts   = useAccounts().data   ?? EMPTY
  const categories = useCategories().data ?? EMPTY
  const allTags    = useTags().data       ?? EMPTY
  const currency = accounts.find(account => account.id === filters.account_id)?.currency

  const params: SummaryParams = useMemo(() => ({
    view:        filters.view,
    from:        filters.from || undefined,
    to:          filters.to   || undefined,
    account_id:  filters.account_id,
    category_id: filters.category_id,
    tags:        filters.tags.length > 0 ? filters.tags : undefined,
    flow:        filters.flow,
  }), [filters])

  // by-account: no account_id so all accounts appear, but category + tags + flow still apply
  const byAccountParams: SummaryParams = useMemo(() => ({
    view:        params.view,
    from:        params.from,
    to:          params.to,
    category_id: params.category_id,
    tags:        params.tags,
    flow:        params.flow,
  }), [params])

  const daily = !!filters.from && filters.from.slice(0, 7) === filters.to.slice(0, 7)
  const byMonth = useByMonth(params, { enabled: !daily })
  const byDay = useByDay(params, { enabled: daily })
  const series = daily ? byDay : byMonth
  const byAccount = useByAccount(byAccountParams)
  const cashflow  = useCashflow(params)

  function handleFlowClick(flow: 'expense' | 'income' | undefined) {
    setFilters(f => ({ ...f, flow }))
  }

  return (
    <>
      <FinanceNav filters={filters} />
      <LedgerViewSwitch view={filters.view ?? 'spending'} onChange={view => setFilters(f => ({ ...f, view }))} />
      <GlobalFilterBar
        filters={filters}
        defaults={defaults}
        accounts={accounts}
        categories={categories}
        tags={allTags}
        onChange={setFilters}
        onClear={() => setFilters({ ...defaults, view: filters.view, tags: [] })}
      />

      <div className="flow-switch" role="group" aria-label={t.chartCashflow}>
        <button type="button" aria-pressed={!filters.flow} onClick={() => handleFlowClick(undefined)}>{t.tableFilterAll}</button>
        <button type="button" aria-pressed={filters.flow === 'income'} onClick={() => handleFlowClick('income')}>{labels.income}</button>
        <button type="button" aria-pressed={filters.flow === 'expense'} onClick={() => handleFlowClick('expense')}>{labels.expense}</button>
      </div>
      <div className="charts-row">
        <SpendingOverTime
          view={params.view}
          data={series.data ?? []}
          currency={currency}
          daily={daily}
          loading={series.isPending}
          error={series.error ? errorMessage(series.error, t) : null}
          selectedFlow={filters.flow}
          onFlowClick={handleFlowClick}
        />
        <SpendingByAccount
          view={params.view}
          showContext={filters.account_id != null}
          data={byAccount.data ?? []}
          loading={byAccount.isPending}
          error={byAccount.error ? errorMessage(byAccount.error, t) : null}
          selectedFlow={filters.flow}
          onFlowClick={handleFlowClick}
        />
      </div>

      <CashflowSankey
        view={params.view}
        data={cashflow.data ?? null}
        currency={currency}
        loading={cashflow.isPending}
        error={cashflow.error ? errorMessage(cashflow.error, t) : null}
        categories={categories}
        selectedCategoryId={filters.category_id}
        onCategoryClick={(id) => setFilters(f => ({ ...f, category_id: id }))}
      />
    </>
  )
}
