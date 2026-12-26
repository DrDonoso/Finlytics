import { useId, useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { SummaryParams } from '../api/types'
import { useAccounts, useCategories, useTags, useOverview, useTransfers } from '../api/queries'
import { useT, categoryLabel, formatDate, DEFAULT_TAG_COLOR, tagTextColor } from '../i18n'
import TransactionsTable from '../components/TransactionsTable'
import TagFilterSelect from '../components/TagFilterSelect'
import PeriodFields, { PeriodLabel } from '../components/PeriodFields'
import FinanceNav, { transferLink } from '../components/FinanceNav'
import TransferReview from '../components/TransferReview'
import { IS_DEMO } from '../demo/config'
import NumericInput from '../components/NumericInput'
import Money from '../components/Money'
import QueryFailure from '../components/QueryFailure'
import { parseAmount } from '../utils/parseNumber'
import { IconArrowDown, IconArrowUp, IconClose, IconLink, IconTag } from '../components/icons'
import { parseFilters, useDebouncedFilter, useUrlFilters } from '../hooks/useUrlFilters'
import type { DateRange } from '../utils'

// The full ledger opens unfiltered; the period is whatever the link or the user sets.
function openRange(): DateRange {
  return { from: '', to: '' }
}

export default function TransactionsPage() {
  const [params] = useSearchParams()
  const status = params.get('transfers')
  if (status === 'pending' || status === 'confirmed' || status === 'rejected') {
    const id = Number(params.get('transfer_tx'))
    const { from, to, account_id, category_id, merchant, flow, tags } = parseFilters(params, openRange())
    return <TransferReview key={params.toString()} status={status}
      scope={{ from, to, account_id, category_id, merchant, flow, tags }}
      transactionId={Number.isSafeInteger(id) && id > 0 ? id : undefined} />
  }
  return <Ledger />
}

function Ledger() {
  const { t, lang, formatNumber } = useT()
  const { filters, setFilters } = useUrlFilters(openRange)
  const pending = useTransfers({ status: 'pending', limit: 1, offset: 0 }, { enabled: !IS_DEMO })
  const pendingCount = pending.isSuccess && !pending.isFetching && pending.data.total > 0
    ? formatNumber(pending.data.total, { decimals: 0 })
    : undefined

  const EMPTY: never[] = useMemo(() => [], [])
  const accounts   = useAccounts().data   ?? EMPTY
  const categories = useCategories().data ?? EMPTY
  const allTags    = useTags().data       ?? EMPTY

  const [panelOpen, setPanelOpen] = useState(false)
  const [searchMerchant, setSearchMerchant] = useState(!!filters.merchant && !filters.description)
  const uid = useId()
  const ids = {
    panel:     `${uid}-panel`,
    account:   `${uid}-account`,
    category:  `${uid}-category`,
    tags:      `${uid}-tags`,
    amountMin: `${uid}-amount-min`,
    amountMax: `${uid}-amount-max`,
    merchant:  `${uid}-merchant`,
  }

  // Text boxes answer every keystroke; the URL follows 300 ms after the last one.
  const [descRaw,      setDescRaw]      = useDebouncedFilter(filters, setFilters, 'description')
  const [merchantRaw,  setMerchantRaw]  = useDebouncedFilter(filters, setFilters, 'merchant')
  const [amountMinRaw, setAmountMinRaw] = useDebouncedFilter(filters, setFilters, 'amount_min')
  const [amountMaxRaw, setAmountMaxRaw] = useDebouncedFilter(filters, setFilters, 'amount_max')

  // Overview / totals — the query key includes the filters, which prevents out-of-order responses
  const overviewParams: SummaryParams = useMemo(() => ({
    view:        filters.view,
    from:        filters.from || undefined,
    to:          filters.to   || undefined,
    account_id:  filters.account_id,
    category_id: filters.category_id,
    currency:    filters.currency,
    tags:        filters.tags.length > 0 ? filters.tags : undefined,
    flow:        filters.flow,
    description: filters.description,
    amount_min:  filters.amount_min,
    amount_max:  filters.amount_max,
    merchant:    filters.merchant,
    day:         filters.day,
  }), [filters])
  const overviewQuery = useOverview(overviewParams)
  const overview = overviewQuery.data ?? null
  const overviewLoading = overviewQuery.isPending

  function clearFilters() {
    setFilters({ from: '', to: '', tags: [] })
  }

  const dynamicEs = useMemo(
    () => Object.fromEntries(categories.filter(c => c.name_es).map(c => [c.name, c.name_es!])),
    [categories],
  )

  const sortedCategories = useMemo(() =>
    [...categories].sort((a, b) =>
      categoryLabel(a.name, lang, dynamicEs).localeCompare(categoryLabel(b.name, lang, dynamicEs))
    ),
    [categories, lang, dynamicEs],
  )

  // A range is one choice, even when both bounds are set.
  const activeFilterCount = (filters.from || filters.to ? 1 : 0)
    + (filters.view ? 1 : 0)
    + (filters.account_id !== undefined ? 1 : 0)
    + (filters.category_id !== undefined ? 1 : 0)
    + (filters.currency ? 1 : 0)
    + (filters.exclude_system ? 1 : 0)
    + filters.tags.length
    + (filters.amount_min !== undefined ? 1 : 0)
    + (filters.amount_max !== undefined ? 1 : 0)
    + (filters.merchant !== undefined ? 1 : 0)
    + (filters.description !== undefined ? 1 : 0)
    + (filters.flow !== undefined ? 1 : 0)
    + (filters.day !== undefined ? 1 : 0)

  const activeAccountName  = accounts.find(a => a.id === filters.account_id)?.name
  const activeCategoryName = categories.find(c => c.id === filters.category_id)?.name
  const amountError = (raw: string) => raw.trim() && !(parseAmount(raw) >= 0) ? t.formInvalidNumber : null

  return (
    <main className="tx-page ledger-page">
      <div className="tx-page-header">
        <div className="dashboard-header-actions">
          <h1 className="tx-page-title">{t.txTitle}</h1>
          {!filters.from && !filters.to && !filters.day && <span className="period-caption">{t.filterPresetAll}</span>}
        </div>
        <Link className="btn-secondary transfer-link" to={transferLink(IS_DEMO ? 'confirmed' : 'pending')}
          title={pendingCount && `${t.transfers.tabs.pending}: ${pendingCount}`}>
          <IconLink size={16} />{t.transfers.review}
          {pendingCount && <span className="notif-badge" aria-hidden="true">{pendingCount}</span>}
        </Link>
      </div>
      {pending.error && <QueryFailure message={t.transfers.pendingError} retry={pending.refetch} />}
      <FinanceNav filters={filters} />

      {/* ── Toolbar: search + filters toggle ─────────────────── */}
      <div className="tx-toolbar">
        <div className="tx-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input
            type="text"
            value={searchMerchant ? merchantRaw : descRaw}
            placeholder={t.ledgerSearch}
            aria-label={searchMerchant ? t.filterMerchant : t.filterDescription}
            onChange={e => (searchMerchant ? setMerchantRaw : setDescRaw)(e.target.value)}
          />
          <select aria-label={t.filterBy} value={searchMerchant ? 'merchant' : 'description'}
            onChange={event => setSearchMerchant(event.target.value === 'merchant')}>
            <option value="description">{t.filterDescription}</option>
            <option value="merchant">{t.filterMerchant}</option>
          </select>
        </div>
        <button
          type="button"
          className="tx-filters-btn"
          onClick={() => setPanelOpen(o => !o)}
          aria-expanded={panelOpen}
          aria-controls={ids.panel}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
          </svg>
          {t.btnFilters}
          {activeFilterCount > 0 && (
            <span className="tx-filters-btn__badge">{activeFilterCount}</span>
          )}
        </button>
      </div>

      {/* ── Filter panel (collapsible) ────────────────────────── */}
      {panelOpen && (
        <div className="tx-filter-panel" id={ids.panel}>
          <PeriodFields range={filters} onChange={range => setFilters(f => ({ ...f, ...range, day: undefined }))} />

          <div className="filter-group">
            <label htmlFor={ids.account}>{t.filterAccount}</label>
            <select
              id={ids.account}
              value={filters.account_id ?? ''}
              onChange={e => setFilters(f => ({
                ...f,
                account_id: e.target.value ? Number(e.target.value) : undefined,
              }))}
            >
              <option value="">{t.filterAllAccounts}</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>

          <div className="filter-group">
            <label htmlFor={ids.category}>{t.filterCategory}</label>
            <select
              id={ids.category}
              value={filters.category_id ?? ''}
              onChange={e => setFilters(f => ({
                ...f,
                category_id: e.target.value ? Number(e.target.value) : undefined,
              }))}
            >
              <option value="">{t.filterAllCategories}</option>
              {sortedCategories.map(c => (
                <option key={c.id} value={c.id}>{categoryLabel(c.name, lang, dynamicEs)}</option>
              ))}
            </select>
          </div>

          {allTags.length > 0 && (
            <div className="filter-group">
              <label id={ids.tags}>{t.filterTag}</label>
              <TagFilterSelect
                availableTags={allTags}
                selected={filters.tags}
                onChange={next => setFilters(f => ({ ...f, tags: next }))}
                labelledBy={ids.tags}
              />
            </div>
          )}

          <div className="filter-group">
            <label htmlFor={ids.amountMin}>{t.filterAmountMin}</label>
            <NumericInput
              id={ids.amountMin}
              value={amountMinRaw}
              placeholder="0"
              onChange={setAmountMinRaw}
              error={amountError(amountMinRaw)}
            />
          </div>

          <div className="filter-group">
            <label htmlFor={ids.amountMax}>{t.filterAmountMax}</label>
            <NumericInput
              id={ids.amountMax}
              value={amountMaxRaw}
              placeholder="∞"
              onChange={setAmountMaxRaw}
              error={amountError(amountMaxRaw)}
            />
          </div>

          <div className="filter-group">
            <label htmlFor={ids.merchant}>{searchMerchant ? t.filterDescription : t.filterMerchant}</label>
            <input
              id={ids.merchant}
              type="text"
              value={searchMerchant ? descRaw : merchantRaw}
              onChange={e => (searchMerchant ? setDescRaw : setMerchantRaw)(e.target.value)}
            />
          </div>
        </div>
      )}

      {/* ── Active filter chips ───────────────────────────────── */}
      {activeFilterCount > 0 && (
        <div className="tx-chips">
          {filters.view && (
            <FilterChip label={filters.view === 'spending' ? t.transfers.spending : t.chartCashflow}
              onRemove={() => setFilters(f => ({ ...f, view: undefined }))} />
          )}
          {(filters.from || filters.to) && (
            <span className="filter-chip">
              <PeriodLabel from={filters.from} to={filters.to} />
              <button type="button" className="filter-chip-remove" aria-label={t.tagChipRemoveNamed(t.selectedPeriod)}
                onClick={() => setFilters(f => ({ ...f, from: '', to: '' }))}><IconClose size={13} /></button>
            </span>
          )}
          {filters.day !== undefined && (
            <FilterChip
              label={`${t.filterChipDay}: ${formatDate(filters.day, lang)}`}
              onRemove={() => setFilters(f => ({ ...f, day: undefined }))}
            />
          )}
          {filters.flow !== undefined && (
            <FilterChip
              className="filter-chip-flow"
              icon={filters.flow === 'expense' ? <IconArrowDown size={13} /> : <IconArrowUp size={13} />}
              label={filters.flow === 'expense' ? t.filterExpenseOnly : t.filterIncomeOnly}
              onRemove={() => setFilters(f => ({ ...f, flow: undefined }))}
            />
          )}
          {filters.currency && (
            <FilterChip label={filters.currency} onRemove={() => setFilters(f => ({ ...f, currency: undefined }))} />
          )}
          {filters.exclude_system && (
            <FilterChip label={t.filterExcludeSystem} onRemove={() => setFilters(f => ({ ...f, exclude_system: undefined }))} />
          )}
          {filters.account_id !== undefined && (
            <FilterChip
              label={activeAccountName ?? `${t.filterAccount} · ${filters.account_id}`}
              onRemove={() => setFilters(f => ({ ...f, account_id: undefined }))}
            />
          )}
          {filters.category_id !== undefined && (
            <FilterChip
              label={activeCategoryName ? categoryLabel(activeCategoryName, lang, dynamicEs) : `${t.filterCategory} · ${filters.category_id}`}
              onRemove={() => setFilters(f => ({ ...f, category_id: undefined }))}
            />
          )}
          {filters.tags.map(tagName => {
            const tag = allTags.find(tg => tg.name === tagName)
            const color = tag?.color || DEFAULT_TAG_COLOR
            const textC = tagTextColor(color)
            return (
              <span
                key={tagName}
                className="filter-chip filter-chip-tag"
                style={{ background: color, color: textC, borderColor: color }}
              >
                {tag?.emoji ? `${tag.emoji} ` : <IconTag size={13} />}{tagName}
                <button
                  type="button"
                  className="filter-chip-remove"
                  onClick={() => setFilters(f => ({ ...f, tags: f.tags.filter(n => n !== tagName) }))}
                  aria-label={t.tagChipRemoveNamed(tagName)}
                  style={{ color: textC }}
                ><IconClose size={13} /></button>
              </span>
            )
          })}
          {filters.amount_min !== undefined && (
            <FilterChip
              label={t.filterAmountMin}
              amount={filters.amount_min}
              currency={overview?.currency}
              onRemove={() => setFilters(f => ({ ...f, amount_min: undefined }))}
            />
          )}
          {filters.amount_max !== undefined && (
            <FilterChip
              label={t.filterAmountMax}
              amount={filters.amount_max}
              currency={overview?.currency}
              onRemove={() => setFilters(f => ({ ...f, amount_max: undefined }))}
            />
          )}
          {filters.description && (
            <FilterChip label={`${t.filterDescription}: ${filters.description}`}
              onRemove={() => setFilters(f => ({ ...f, description: undefined }))} />
          )}
          {filters.merchant !== undefined && (
            <FilterChip
              label={`${t.filterMerchant}: ${filters.merchant}`}
              onRemove={() => setFilters(f => ({ ...f, merchant: undefined }))}
            />
          )}
          <button type="button" className="btn-secondary" onClick={clearFilters}>
            {t.filterClear}
          </button>
        </div>
      )}

      {/* ── Totals panel ──────────────────────────────────── */}
      <div className="tx-totals ledger-totals">
        {overviewLoading ? (
          [0, 1].map(i => (
            <div key={i} className="tx-total">
              <div className="skeleton" style={{ width: 80, height: 13, marginBottom: 6 }} />
              <div className="skeleton" style={{ width: 110, height: 26 }} />
            </div>
          ))
        ) : overviewQuery.error ? (
          <QueryFailure message={t.statementSummaryError} retry={overviewQuery.refetch} />
        ) : overview ? (
          <>
            <div className="tx-total">
              <span className="tx-total-label">{t.kpiCurrentNet}</span>
              <Money className="tx-total-value" value={overview.net} currency={overview.currency} signed />
            </div>
            <div className="tx-total tx-total--income">
              <span className="tx-total-label">{filters.view === 'cashflow' ? t.transfers.inflows : t.kpiTotalIncome}</span>
              <Money className="tx-total-value" value={overview.total_income} currency={overview.currency} />
            </div>
            <div className="tx-total tx-total--expense">
              <span className="tx-total-label">{filters.view === 'cashflow' ? t.transfers.outflows : t.kpiTotalExpense}</span>
              <Money className="tx-total-value" value={overview.total_expense} currency={overview.currency} />
            </div>
          </>
        ) : null}
      </div>

      {/* ── Transactions table (full-page, 25 rows) ───────── */}
      <TransactionsTable
        globalFilters={filters}
        accounts={accounts}
        categories={categories}
        allTags={allTags}
        pageSize={25}
        description={filters.description}
        amountMin={filters.amount_min}
        amountMax={filters.amount_max}
        merchant={filters.merchant}
        hideInternalFilters
      />
    </main>
  )
}

function FilterChip({ label, onRemove, icon, className, amount, currency }: {
  label: string
  amount?: number
  currency?: string
  onRemove: () => void
  icon?: ReactNode
  className?: string
}) {
  const { t } = useT()
  return (
    <span className={className ? `filter-chip ${className}` : 'filter-chip'}>
      {icon}{label}{amount != null && <>: <Money value={amount} currency={currency} /></>}
      <button
        type="button"
        className="filter-chip-remove"
        onClick={onRemove}
        aria-label={t.tagChipRemoveNamed(label)}
      ><IconClose size={13} /></button>
    </span>
  )
}
