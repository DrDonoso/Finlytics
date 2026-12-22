import { useState, useEffect, useMemo, useRef } from 'react'
import type { GlobalFilters, SummaryParams } from '../api/types'
import { deleteStatementMonth, downloadStatementOriginal } from '../api/client'
import { useQueryClient } from '@tanstack/react-query'
import {
  queryKeys,
  useAccounts, useCategories, useTags,
  useStatementMonths, useStatementOriginals,
  useOverview, useByCategory,
} from '../api/queries'
import { errorMessage } from '../api/errors'
import { useToast } from '../contexts/ToastContext'
import { langLocale, useT } from '../i18n'
import type { Lang } from '../i18n'
import { IconDownload, IconFileText, TrendArrow } from '../components/icons'
import TransactionsTable from '../components/TransactionsTable'
import CategoryMovers from '../components/CategoryMovers'
import ConfirmDialog from '../components/ConfirmDialog'
import QueryFailure from '../components/QueryFailure'
import FinanceNav from '../components/FinanceNav'
import ImportLauncher from '../components/ImportLauncher'
import MonthPicker from '../components/MonthPicker'
import { previousCalendarMonth, computeDelta, type DeltaResult } from '../utils/comparison'

// ─── Helpers ─────────────────────────────────────────────────────────────────

function lastDayOf(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatMonthLabel(year: number, month: number, lang: Lang): string {
  const locale = langLocale(lang)
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
    new Date(year, month - 1, 1),
  )
}

function todayYM(): { y: number; m: number } {
  const d = new Date()
  return { y: d.getFullYear(), m: d.getMonth() + 1 }
}

// ─── KPI delta badge for month-over-month comparison ─────────────────────────

function TxDeltaBadge({ delta, invert, neutral }: { delta: DeltaResult | null; invert?: boolean; neutral?: boolean }) {
  const { t, formatPercent } = useT()
  if (!delta) return null
  if (delta.isNew) return <span className="header-kpi-delta header-kpi-delta-neutral">{t.stmtsDeltaNew}</span>
  if (delta.pct === null) return null
  const isUp   = delta.abs > 0
  const cls = neutral || delta.abs === 0
    ? 'header-kpi-delta-neutral'
    : (invert ? !isUp : isUp) ? 'header-kpi-delta-good' : 'header-kpi-delta-bad'
  return <span className={`header-kpi-delta ${cls}`}><TrendArrow value={delta.abs} /> {formatPercent(delta.pct, { signed: true })}</span>
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function StatementsPage() {
  const { t, lang, formatCurrency } = useT()
  const showToast = useToast()

  const queryClient = useQueryClient()

  // Stable empty array: `?? []` creates a new reference each render and would break downstream deps.
  const EMPTY: never[] = useMemo(() => [], [])

  // Selected month
  const [selY, setSelY] = useState(0)
  const [selM, setSelM] = useState(0)

  // Selected account filter (undefined = all accounts)
  const [selAccountId, setSelAccountId] = useState<number | undefined>(undefined)

  // Reference data for TransactionsTable / ImportModal
  const accountsQuery = useAccounts()
  const accounts = accountsQuery.data ?? EMPTY
  const categories = useCategories().data ?? EMPTY
  const allTags    = useTags().data       ?? EMPTY

  // Statement months list (from API — sorted DESC)
  const monthsQuery = useStatementMonths(selAccountId)
  const months = monthsQuery.data ?? EMPTY
  const monthsLoading = monthsQuery.isPending
  const monthsError = monthsQuery.error ? errorMessage(monthsQuery.error, t) : null

  // Modal / UX state
  const [deleteTarget, setDeleteTarget] = useState<{
    year: number; month: number; monthLabel: string; accountId?: number; accountName: string; count: number
  } | null>(null)
  const [deleteError, setDeleteError] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [deleting,   setDeleting]   = useState(false)

  // Originals dropdown UI state
  const [originalsDropdownOpen, setOriginalsDropdownOpen] = useState(false)
  const originalsDropdownRef = useRef<HTMLDivElement>(null)

  // When the month list changes (initial load or after import/delete), land on the most recent month.
  // react-query shares structure: a refetch with identical data keeps the same reference and does not land again.
  const [landedOn, setLandedOn] = useState<typeof months | null>(null)
  if (landedOn !== months && (months.length > 0 || !monthsLoading)) {
    const { y, m } = months.length > 0 ? { y: months[0].year, m: months[0].month } : todayYM()
    setLandedOn(months)
    setSelY(y)
    setSelM(m)
  }

  // Close the originals dropdown when the month or account changes.
  const selection = `${selAccountId ?? ''}:${selY}-${selM}`
  const [dropdownSelection, setDropdownSelection] = useState(selection)
  if (dropdownSelection !== selection) {
    setDropdownSelection(selection)
    setOriginalsDropdownOpen(false)
  }

  // ── Derived date strings ────────────────────────────────────────────────────
  const from = selY ? `${selY}-${pad2(selM)}-01` : ''
  const to   = selY ? `${selY}-${pad2(selM)}-${pad2(lastDayOf(selY, selM))}` : ''

  // Global filters for TransactionsTable — month-scoped, account-scoped
  const globalFilters = useMemo<GlobalFilters>(() => ({ from, to, account_id: selAccountId, tags: [] }), [from, to, selAccountId])

  // Whether the selected month has any data (avoids unnecessary overview fetch)
  const currentMonthHasData = months.some(s => s.year === selY && s.month === selM)

  // Params for the selected month and the previous one (KPI deltas). In useMemo so the key does not change each render.
  const monthParams: SummaryParams = useMemo(() => ({ from, to, account_id: selAccountId }), [from, to, selAccountId])
  const prevRange = useMemo(() => (from ? previousCalendarMonth(from) : null), [from])
  const prevParams: SummaryParams | undefined = useMemo(
    () => (prevRange ? { from: prevRange.from, to: prevRange.to, account_id: selAccountId } : undefined),
    [prevRange, selAccountId],
  )

  // Summaries are only fetched when the selected month has data.
  const summaryEnabled = Boolean(from && to && currentMonthHasData)

  const overviewQuery     = useOverview(monthParams, { enabled: summaryEnabled })
  const prevOverviewQuery = useOverview(prevParams,  { enabled: summaryEnabled && Boolean(prevParams) })
  const overview        = overviewQuery.data ?? null
  const overviewLoading = overviewQuery.isPending
  const prevOverview    = prevOverviewQuery.data?.num_transactions && !prevOverviewQuery.error ? prevOverviewQuery.data : null

  const selByCatQuery  = useByCategory(monthParams, { enabled: summaryEnabled })
  const prevByCatQuery = useByCategory(prevParams,  { enabled: summaryEnabled && Boolean(prevParams) })
  const selByCat         = selByCatQuery.data  ?? EMPTY
  const prevByCat        = prevByCatQuery.data  ?? EMPTY
  const selByCatLoading  = selByCatQuery.isPending
  const prevByCatLoading = prevByCatQuery.isPending
  const byCatError = selByCatQuery.error || prevByCatQuery.error ? errorMessage(selByCatQuery.error ?? prevByCatQuery.error, t) : null

  // Original PDFs available for the selected month
  const originalsQuery = useStatementOriginals(selY, selM, selAccountId, { enabled: Boolean(selY && selM) })
  const originals = originalsQuery.data ?? EMPTY

  // ── Close originals dropdown on outside click ────────────────────────────────
  useEffect(() => {
    if (!originalsDropdownOpen) return
    function handleClickOutside(e: MouseEvent) {
      if (originalsDropdownRef.current && !originalsDropdownRef.current.contains(e.target as Node)) {
        setOriginalsDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [originalsDropdownOpen])

  // ── Navigation helpers ──────────────────────────────────────────────────────
  // months[] is DESC-sorted (newest first). "prev" = earlier in time = higher idx; "next" = later = lower idx.
  const selIdx        = months.findIndex(s => s.year === selY && s.month === selM)
  const prevDataMonth = selIdx >= 0 && selIdx + 1 < months.length ? months[selIdx + 1] : null
  const nextDataMonth = selIdx > 0 ? months[selIdx - 1] : null

  const isPrevDisabled = prevDataMonth === null
  const isNextDisabled = nextDataMonth === null

  function navPrev() {
    if (!prevDataMonth) return
    setSelY(prevDataMonth.year)
    setSelM(prevDataMonth.month)
  }

  function navNext() {
    if (!nextDataMonth) return
    setSelY(nextDataMonth.year)
    setSelM(nextDataMonth.month)
  }

  // ── Derived display values ──────────────────────────────────────────────────
  const today       = todayYM()
  const oldest      = months.length > 0 ? months[months.length - 1] : null
  const monthLabel    = selY ? formatMonthLabel(selY, selM, lang) : ''
  const monthInputVal = selY ? `${selY}-${pad2(selM)}` : ''
  const minMonthVal   = oldest ? `${oldest.year}-${pad2(oldest.month)}` : undefined
  const maxMonthVal   = `${today.y}-${pad2(today.m)}`
  const activeMonths  = months.map(s => `${s.year}-${pad2(s.month)}`)

  const isEmpty  = !monthsLoading && !currentMonthHasData
  const hasData  = currentMonthHasData
  // The delete endpoint also removes opening balances, which the overview excludes.
  const count = months.find(s => s.year === selY && s.month === selM)?.count
  const accountName = selAccountId == null ? t.filterAllAccounts : accounts.find(a => a.id === selAccountId)?.name

  // After delete or import: refresh months, summaries, originals and the table.
  function refreshMonthData() {
    queryClient.invalidateQueries({ queryKey: ['statements'] })
    queryClient.invalidateQueries({ queryKey: ['summary'] })
    queryClient.invalidateQueries({ queryKey: queryKeys.transactionsAll })
    queryClient.invalidateQueries({ queryKey: queryKeys.accounts })
    queryClient.invalidateQueries({ queryKey: queryKeys.mortgages })
  }

  // ── Delete handler ──────────────────────────────────────────────────────────
  async function handleDeleteConfirm() {
    if (!deleteTarget || deleting) return
    const { year, month, accountId } = deleteTarget
    setDeleting(true)
    setDeleteError(false)
    try {
      const result = await deleteStatementMonth(year, month, accountId)
      setDeleteTarget(null)
      showToast(`${t.stmtsDeleteOk} · ${result.deleted}`)
      refreshMonthData()
    } catch {
      setDeleteError(true)
      refreshMonthData()
    } finally {
      setDeleting(false)
    }
  }

  async function download(original: typeof originals[number]) {
    setOriginalsDropdownOpen(false)
    setDownloadError(null)
    try {
      await downloadStatementOriginal(original.import_run_id, original.source_filename)
    } catch {
      setDownloadError(selection)
    }
  }

  // ── Early return: loading ───────────────────────────────────────────────────
  if (monthsLoading) {
    return (
      <main className="tx-page">
        <h1 className="tx-page-title">{t.navStatements}</h1>
        <div className="spinner-wrap"><div className="spinner" /></div>
      </main>
    )
  }

  // ── Early return: error ─────────────────────────────────────────────────────
  if (monthsError) {
    return (
      <main className="tx-page">
        <h1 className="tx-page-title">{t.navStatements}</h1>
        <QueryFailure message={`${t.kpiErrorLoading}${monthsError}`} retry={monthsQuery.refetch} />
      </main>
    )
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- page-wide arrow-key month navigation, caught as it bubbles from any control
    <main
      className="tx-page stmts-page"
      onKeyDown={e => {
        // Skip keys an editable control needs, and anything typed inside a dialog
        const target = e.target as HTMLElement
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return
        if (target.closest('dialog, [role="dialog"]')) return
        if (e.key === 'ArrowLeft')  navPrev()
        if (e.key === 'ArrowRight') navNext()
      }}
    >
      {/* ── Account selector + Import button ──────────────────── */}
      <h1 className="tx-page-title">{t.navStatements}</h1>
      <FinanceNav filters={globalFilters} />
      {accountsQuery.error && <QueryFailure message={errorMessage(accountsQuery.error, t)} retry={accountsQuery.refetch} />}
      <div className="stmts-account-bar">
        {accounts.length > 1 && (
          <>
            <label htmlFor="stmts-acct-sel">{t.filterAccount}</label>
            <select
              id="stmts-acct-sel"
              value={selAccountId ?? ''}
              onChange={e => setSelAccountId(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="">{t.filterAllAccounts}</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </>
        )}
        <ImportLauncher />
      </div>

      {/* ── Month nav bar ─────────────────────────────────────── */}
      <div className="month-nav">
        <button
          type="button"
          className="month-nav-arrow"
          onClick={navPrev}
          aria-label={t.stmtsPrev}
          aria-disabled={isPrevDisabled}
          disabled={isPrevDisabled}
        >‹</button>

        <MonthPicker
          value={monthInputVal}
          min={minMonthVal}
          max={maxMonthVal}
          activeMonths={activeMonths}
          onChange={v => {
            const [y, m] = v.split('-').map(Number)
            if (!isNaN(y) && !isNaN(m) && m >= 1 && m <= 12) {
              setSelY(y); setSelM(m)
            }
          }}
        />

        <button
          type="button"
          className="month-nav-arrow"
          onClick={navNext}
          aria-label={t.stmtsNext}
          aria-disabled={isNextDisabled}
          disabled={isNextDisabled}
        >›</button>
      </div>

      {/* ── Month summary header — loading skeleton ────────────── */}
      {hasData && overviewLoading && (
        <div className="month-header">
          <div className="tx-totals">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="tx-total">
                <div className="skeleton" style={{ width: 80, height: 11, marginBottom: 6 }} />
                <div className="skeleton" style={{ width: 110, height: 24 }} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Month summary header — loaded ─────────────────────── */}
      {hasData && overviewQuery.error && <QueryFailure message={t.statementSummaryError} retry={overviewQuery.refetch} />}
      {originalsQuery.error && <QueryFailure message={t.statementsDownloadError} retry={originalsQuery.refetch} />}
      {downloadError === selection && <p role="alert" className="import-error">{t.statementsDownloadError}</p>}
      {hasData && !overviewLoading && overview && (
        <div className="month-header">
        <div className="tx-totals">
          <div className="tx-total">
            <span className="tx-total-label">{t.kpiTransactions}</span>
            <span className="tx-total-value">{overview.num_transactions}</span>
            <TxDeltaBadge delta={computeDelta(overview.num_transactions, prevOverview?.num_transactions)} neutral />
          </div>
          <div className="tx-total tx-total--income">
            <span className="tx-total-label">{t.kpiTotalIncome}</span>
            <span className="tx-total-value private">+{formatCurrency(overview.total_income, overview.currency)}</span>
            <TxDeltaBadge delta={computeDelta(overview.total_income, prevOverview?.total_income)} />
          </div>
          <div className="tx-total tx-total--expense">
            <span className="tx-total-label">{t.kpiTotalExpense}</span>
            <span className="tx-total-value private">−{formatCurrency(overview.total_expense, overview.currency)}</span>
            <TxDeltaBadge delta={computeDelta(overview.total_expense, prevOverview?.total_expense)} invert />
          </div>
          <div className={`tx-total tx-total--${overview.net >= 0 ? 'income' : 'expense'}`}>
            <span className="tx-total-label">{t.kpiNet}</span>
            <span className="tx-total-value private">{formatCurrency(overview.net, overview.currency)}</span>
            <TxDeltaBadge delta={computeDelta(overview.net, prevOverview?.net)} />
          </div>
        </div>
        {originals.length > 0 && (
          <div className="stmts-download-wrap" ref={originalsDropdownRef}>
            <button
              type="button"
              className="btn-download-original"
              title={t.stmtsDownloadOriginal}
              onClick={() => {
                if (originals.length === 1) {
                  void download(originals[0])
                } else {
                  setOriginalsDropdownOpen(v => !v)
                }
              }}
            >
              <IconDownload size={15} /> {t.stmtsDownloadOriginal}
            </button>
            {originals.length > 1 && originalsDropdownOpen && (
              <div className="originals-dropdown" role="menu" aria-label={t.stmtsDownloadOriginalDropdown}>
                {originals.map(o => (
                  <button
                    key={o.import_run_id}
                    type="button"
                    className="originals-dropdown-item"
                    role="menuitem"
                    onClick={() => void download(o)}
                  >
                    <span className="originals-dropdown-item-filename"><IconFileText size={14} /> {o.source_filename}</span>
                    <span className="originals-dropdown-item-account">{o.account_name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        </div>
      )}

      {/* ── Empty state ───────────────────────────────────────── */}
      {isEmpty && (
        <div className="state-box stmts-empty">
          <IconFileText size={18} />
          <strong style={{ fontSize: 16 }}>{t.stmtsEmptyTitle(monthLabel)}</strong>
          <span>{t.stmtsEmptyHint}</span>
          <ImportLauncher />
        </div>
      )}

      {/* ── Category movers (selected month vs previous month) ── */}
      {hasData && (
        <div className="charts-row-full stmts-movers-wrap">
          <CategoryMovers
            current={selByCat}
            currency={overview?.currency}
            previous={prevByCat}
            categories={categories}
            loading={selByCatLoading}
            prevLoading={prevByCatLoading}
            error={byCatError}
          />
        </div>
      )}

      {/* ── Transactions table (only when month has data) ─────── */}
      {hasData && (
        <TransactionsTable
          globalFilters={globalFilters}
          accounts={accounts}
          categories={categories}
          allTags={allTags}
          pageSize={25}
          hideInternalFilters
          onEditSuccess={() => {
            // Editing a transaction changes the current month's KPIs (and the previous month's in deltas).
            queryClient.invalidateQueries({ queryKey: ['summary', 'overview'] })
            queryClient.invalidateQueries({ queryKey: ['summary', 'by-category'] })
          }}
          headerAction={
            <button
              type="button"
              className="btn-icon-trash"
              disabled={!accountName || !count || monthsQuery.isFetching || accountsQuery.isError}
              onClick={() => {
                if (!accountName || !count) return
                setDeleteError(false)
                setDeleteTarget({ year: selY, month: selM, monthLabel, accountId: selAccountId, accountName, count })
              }}
              aria-label={t.stmtsDeleteMonth}
              title={t.stmtsDeleteMonth}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6l-1 14H6L5 6"/>
                <path d="M10 11v6M14 11v6"/>
                <path d="M9 6V4h6v2"/>
              </svg>
            </button>
          }
        />
      )}

      {/* ── Delete modal ──────────────────────────────────────── */}
      {deleteTarget && (
        <ConfirmDialog
          title={t.stmtsDeleteTitle(deleteTarget.monthLabel)}
          action={t.statementsDeleteCount(deleteTarget.count)}
          pending={deleting}
          destructive
          error={deleteError ? t.statementsDeleteError : null}
          confirmDisabled={deleteError}
          onConfirm={handleDeleteConfirm}
          onCancel={() => setDeleteTarget(null)}
        >
          <strong>{t.filterAccount}: {deleteTarget.accountName}</strong>
          <p>{t.stmtsDeleteBody(deleteTarget.count, deleteTarget.monthLabel)}</p>
        </ConfirmDialog>
      )}

    </main>
  )
}
