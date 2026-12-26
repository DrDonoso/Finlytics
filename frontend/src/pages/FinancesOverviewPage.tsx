import { useState } from 'react'
import { Link } from 'react-router'
import type { SummaryParams } from '../api/types'
import {
  firstLedgerPage, useAccounts, useByAccount, useByCategory, useByMerchant, useCategories, useOverview, useTags, useTransactions,
} from '../api/queries'
import { errorMessage } from '../api/errors'
import FinanceNav, { financeLink } from '../components/FinanceNav'
import GlobalFilterBar from '../components/GlobalFilterBar'
import ImportLauncher from '../components/ImportLauncher'
import KpiCards from '../components/KpiCards'
import LedgerViewSwitch from '../components/LedgerViewSwitch'
import Money from '../components/Money'
import QueryFailure from '../components/QueryFailure'
import SpendingHeatmap from '../components/SpendingHeatmap'
import SpendingRanking from '../components/SpendingRanking'
import TransactionsTable from '../components/TransactionsTable'
import { IconArrowRight } from '../components/icons'
import { useUrlFilters } from '../hooks/useUrlFilters'
import { categoryLabel, useT } from '../i18n'
import { defaultRange, type DateRange } from '../utils'

export default function FinancesOverviewPage() {
  const { t, lang } = useT()
  const { filters, setFilters, defaults } = useUrlFilters(defaultRange, 'spending')
  const [beforeZoom, setBeforeZoom] = useState<DateRange | null>(null)
  const accounts = useAccounts().data ?? []
  const categories = useCategories().data ?? []
  const tags = useTags().data ?? []
  const balances = useByAccount()
  const dynamicEs = Object.fromEntries(categories.filter(c => c.name_es).map(c => [c.name, c.name_es!]))
  const { from, to, merchant, category_id, day } = filters
  const shared: SummaryParams = {
    view: filters.view,
    from: from || undefined, to: to || undefined, account_id: filters.account_id, day,
    tags: filters.tags.length ? filters.tags : undefined, flow: filters.flow,
  }
  const params = { ...shared, merchant, category_id }
  const overview = useOverview(params)
  const ledgerFilters = { ...filters, exclude_system: true }
  const ledger = useTransactions(firstLedgerPage(ledgerFilters))
  const ledgerLabel = ledger.data && !ledger.isPlaceholderData ? t.transactionsForPeriod(ledger.data.total) : t.btnViewTransactions
  const last = !ledger.isPlaceholderData && ledger.data?.items[0]
  const currency = overview.data?.currency ?? accounts.find(a => a.id === filters.account_id)?.currency
  // Each ranking retains its peers while filtering the other views.
  const byCategory = useByCategory({ ...shared, merchant })
  const byMerchant = useByMerchant({ ...shared, category_id })
  const merchantBase = useOverview({ ...shared, category_id }, { enabled: !!merchant })
  const categoryBase = useOverview({ ...shared, merchant }, { enabled: category_id != null })
  const transactionUrl = financeLink('/transactions', ledgerFilters)
  const selected = category_id != null || merchant || day || beforeZoom

  function restorePeriod() {
    if (!beforeZoom) return
    setFilters(f => ({ ...f, ...beforeZoom }))
    setBeforeZoom(null)
  }

  return (
    <main className="dashboard finances-page">
      <div className="page-heading">
        <h1>{t.navFinances}</h1>
        <LedgerViewSwitch view={filters.view ?? 'spending'} onChange={view => setFilters(f => ({ ...f, view }))} />
        <ImportLauncher />
      </div>
      <FinanceNav filters={filters} />
      <GlobalFilterBar
        filters={filters} defaults={defaults} accounts={accounts} categories={categories} tags={tags}
        onChange={next => {
          if (next.from !== from || next.to !== to) setBeforeZoom(null)
          setFilters(next)
        }}
        onClear={() => { setFilters({ ...defaults, view: filters.view, tags: [] }); setBeforeZoom(null) }}
      />
      {overview.error ? (
        <QueryFailure message={t.statementSummaryError} retry={overview.refetch} />
      ) : overview.isPending ? <div className="skeleton summary-loading" role="status">{t.loading}</div> : (
        <KpiCards
          overview={overview.data}
          params={params}
          action={<Link to={transactionUrl} className="card-link">{ledgerLabel} <IconArrowRight size={15} /></Link>}
        />
      )}
      {selected && (
        <button type="button" className="btn-clear-filters" onClick={() => {
          setFilters(f => ({ ...f, ...beforeZoom, category_id: undefined, merchant: undefined, day: undefined }))
          setBeforeZoom(null)
        }}>{t.drillDownClearAll}</button>
      )}
      <div className="charts-row-category">
        <SpendingRanking title={filters.view === 'cashflow' ? t.transfers.byCategory : t.chartByCategory}
          cashflow={filters.view === 'cashflow'} currency={currency} loading={byCategory.isPending} retry={byCategory.refetch}
          periodExpense={(category_id == null ? overview : categoryBase).data?.total_expense}
          error={byCategory.error ? errorMessage(byCategory.error, t) : null}
          rows={(byCategory.data ?? []).map(item => ({
            id: item.category_id, name: categoryLabel(item.category, lang, dynamicEs), amount: item.amount,
            selected: category_id === item.category_id,
            toggle: () => setFilters(f => ({ ...f, category_id: f.category_id === item.category_id ? undefined : item.category_id })),
          }))} />
        <Link to={transactionUrl} className="btn-primary mobile-ledger-link">{ledgerLabel} <IconArrowRight size={16} /></Link>
        {last && (
          <Link to={transactionUrl} className="card mobile-latest">
            <strong>{t.lastTransaction}</strong>
            <span>{last.merchant || last.description}</span>
            <Money value={last.amount} currency={last.currency} signed className={last.amount < 0 ? 'expense' : 'income'} />
          </Link>
        )}
        <SpendingRanking merchants title={t.topMerchantsTitle} currency={currency} loading={byMerchant.isPending} retry={byMerchant.refetch}
          periodExpense={(merchant ? merchantBase : overview).data?.total_expense}
          error={byMerchant.error ? errorMessage(byMerchant.error, t) : null}
          rows={(byMerchant.data ?? []).slice(0, 8).map(item => ({
            id: item.merchant, name: item.merchant, amount: item.amount,
            selected: merchant === item.merchant,
            toggle: () => setFilters(f => ({ ...f, merchant: f.merchant === item.merchant ? undefined : item.merchant })),
          }))} />
      </div>
      <SpendingHeatmap
        globalFilters={ledgerFilters}
        currency={currency}
        onSelectPeriod={(start, end) => {
          setBeforeZoom({ from, to })
          setFilters(f => ({ ...f, from: start, to: end, day: undefined }))
        }}
        onResetPeriod={beforeZoom ? restorePeriod : undefined}
      />
      <TransactionsTable
        globalFilters={ledgerFilters} accounts={accounts} categories={categories} allTags={tags}
        hideInternalFilters
        headerAction={<Link className="card-link" to={transactionUrl}>{t.btnViewTransactions} <IconArrowRight size={15} /></Link>}
      />
      <div className="history-reference">
        {t.dashboardAllAccounts}
        {balances.error ? <QueryFailure message={errorMessage(balances.error, t)} retry={balances.refetch} />
          : <Money value={balances.data?.reduce((sum, account) => sum + account.net, 0)} />}
      </div>
    </main>
  )
}
