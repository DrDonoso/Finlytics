/** In-memory demo store.
 *
 * One list of transactions is the single source of truth: the ledger, every KPI,
 * every chart and every `tx_count` are derived from it on each request. That is
 * the whole point of this file — the old `api/mock.ts` returned aggregates from
 * frozen constants while edits went to separate mutable arrays, so a change made
 * in the UI never showed up in the totals.
 *
 * Filter semantics mirror `src/finlytics/db/queries.py::_apply_filters`:
 *   · `from`/`to`/`day` compare ISO dates inclusively
 *   · `tags` matches ANY of the given tags (SQL `IN`), not all of them
 *   · `amount_min`/`amount_max` compare the ABSOLUTE amount
 *   · `description`/`merchant` are case-insensitive substring matches
 *   · `flow=expense` is `amount < 0`, `flow=income` is `amount > 0`
 *
 * State lives in module scope and is intentionally NOT persisted: a reload gives
 * every visitor the same clean scenario back.
 */

import type {
  Account, AccountSummary, CashflowSummary, Category, CategorySummary,
  BudgetCategory, BudgetOverview, BudgetSuggestion,
  CombinedOverview, DaySummary, FidelityEvolution, FidelityKpis, FidelityLots,
  FidelityReminderResponse, InvestmentConnection, InvestmentPortfolio,
  MerchantSummary, MonthSummary, MortgageBalancePoint, MortgageSimulation, MortgageSimulationRequest,
  Overview, SummaryMonths,
  RecurringOverview, RecurringPayment, RecurringSuggestion, Tag, Transaction, TransactionPage, TransactionPatch,
  LedgerView, TransferLeg, TransferPage, TransferPair,
} from '../api/types'
import type { FixedSchedulePrepayment } from '../mortgage/calc'
import { buildFixedSchedule } from '../mortgage/calc'
import { monthRange } from '../utils'
import { addDays, isoDate } from '../utils/dates'
import { buildScenario, dayInMonth, INSURANCE_NOTICE_DAYS } from './scenario'

const today = new Date()
const scenario = buildScenario(today)

/** Newest-first, matching the API's default `sort=date&order=desc`. */
let transactions: Transaction[] = scenario.transactions

export const { sampleStatement } = scenario

export function reviewSampleStatement(category: string, skipDuplicate: boolean) {
  const { rows, suggestion, duplicate } = sampleStatement
  const reviewed = rows.map(row => ({
    ...row,
    category: row.id === suggestion.id ? category : row.category,
    skipped: skipDuplicate && row.id === duplicate.id,
  }))
  const included = reviewed.filter(row => !row.skipped)
  const expense = included.reduce((sum, row) => sum + row.costCents, 0) / 100
  return { rows: reviewed, included, expense }
}

export function confirmSampleStatement(category: string, skipDuplicate: boolean) {
  const { account, rows } = sampleStatement
  const { included } = reviewSampleStatement(category, skipDuplicate)
  const batch: Transaction[] = included.map(row => ({
    id: row.id,
    transaction_date: row.date,
    amount: -row.costCents / 100,
    currency: account.currency,
    account: account.name,
    description: row.merchant,
    merchant: row.merchant,
    category: row.category,
    category_confidence: null,
    balance_after: null,
    tags: [],
  }))

  // The four reserved IDs survive ledger edits and identify only this example, even on replay.
  const sampleIds = new Set(rows.map(row => row.id))
  transactions = [...transactions.filter(tx => !sampleIds.has(tx.id)), ...batch]
    .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || b.id - a.id)
}

// ─── Filtering ────────────────────────────────────────────────────────────────

export interface Filters {
  view?: LedgerView
  from?: string
  to?: string
  day?: string
  account_id?: number
  category_id?: number
  currency?: string
  tags?: string[]
  flow?: string
  description?: string
  amount_min?: number
  amount_max?: number
  merchant?: string
}

function accountNameById(id: number): string | undefined {
  return scenario.accounts.find(a => a.id === id)?.name
}

function categoryNameById(id: number): string | undefined {
  return scenario.categories.find(c => c.id === id)?.name
}

function includesCI(haystack: string | null | undefined, needle: string): boolean {
  if (!haystack) return false
  return haystack.toLowerCase().includes(needle.trim().toLowerCase())
}

export function applyFilters(rows: Transaction[], f: Filters): Transaction[] {
  const accountName = f.account_id !== undefined ? accountNameById(f.account_id) : undefined
  const categoryName = f.category_id !== undefined ? categoryNameById(f.category_id) : undefined
  const wantedTags = f.tags?.map(t => t.trim().toLowerCase()).filter(Boolean) ?? []

  return rows.filter(tx => {
    if (tx.is_system) return false
    if (f.view === 'spending' && tx.transfer_status === 'confirmed') return false
    if (f.currency && tx.currency !== f.currency) return false
    if (f.from && tx.transaction_date < f.from) return false
    if (f.to && tx.transaction_date > f.to) return false
    if (f.day && tx.transaction_date !== f.day) return false
    // An unknown account_id/category_id must match nothing, not everything.
    if (f.account_id !== undefined && tx.account !== accountName) return false
    if (f.category_id !== undefined && tx.category !== categoryName) return false
    if (wantedTags.length > 0) {
      const own = new Set(tx.tags.map(tag => tag.toLowerCase()))
      if (!wantedTags.some(tag => own.has(tag))) return false
    }
    if (f.flow === 'expense' && tx.amount >= 0) return false
    if (f.flow === 'income' && tx.amount <= 0) return false
    if (f.description?.trim() && !includesCI(tx.description, f.description)) return false
    if (f.merchant?.trim() && !includesCI(tx.merchant, f.merchant)) return false
    if (f.amount_min !== undefined && Math.abs(tx.amount) < f.amount_min) return false
    if (f.amount_max !== undefined && Math.abs(tx.amount) > f.amount_max) return false
    return true
  })
}

// ─── Rounding ─────────────────────────────────────────────────────────────────

/** Summing floats accumulates error; every aggregate is rounded to cents. */
function cents(n: number): number {
  return Math.round(n * 100) / 100
}

// ─── Reference lists (tx_count derived live) ──────────────────────────────────

export function listAccounts(): Account[] {
  return scenario.accounts.map(a => ({
    ...a,
    tx_count: transactions.filter(t => t.account === a.name).length,
  }))
}

export function listCategories(): Category[] {
  return scenario.categories.map(c => ({
    ...c,
    tx_count: transactions.filter(t => t.category === c.name).length,
  }))
}

export function listTags(): Tag[] {
  return scenario.tags.map(t => ({
    ...t,
    tx_count: transactions.filter(tx => tx.tags.includes(t.name)).length,
  }))
}

// ─── Transactions ─────────────────────────────────────────────────────────────

const SORT_KEYS = ['date', 'amount', 'description', 'merchant', 'category', 'account'] as const
type SortKey = typeof SORT_KEYS[number]

function sortValue(tx: Transaction, key: SortKey): string | number | null {
  switch (key) {
    case 'amount': return tx.amount
    case 'description': return tx.description
    case 'merchant': return tx.merchant
    case 'category': return tx.category
    case 'account': return tx.account
    case 'date': return tx.transaction_date
  }
}

export function listTransactions(
  f: Filters,
  opts: { limit?: number; offset?: number; sort?: string; order?: string } = {},
): TransactionPage {
  const filtered = applyFilters(transactions, f)

  const key: SortKey = (SORT_KEYS as readonly string[]).includes(opts.sort ?? '')
    ? opts.sort as SortKey
    : 'date'
  const dir = opts.order === 'asc' ? 1 : -1

  const sorted = [...filtered].sort((a, b) => {
    const av = sortValue(a, key)
    const bv = sortValue(b, key)
    // NULLS LAST regardless of direction, matching the backend's nullslast().
    if (av === null && bv === null) return b.id - a.id
    if (av === null) return 1
    if (bv === null) return -1
    let cmp: number
    if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv
    else cmp = String(av).localeCompare(String(bv))
    // Stable secondary sort on id desc, as the backend does.
    return cmp !== 0 ? cmp * dir : b.id - a.id
  })

  const limit = opts.limit ?? 50
  const offset = opts.offset ?? 0
  return { items: sorted.slice(offset, offset + limit), total: sorted.length, limit, offset }
}

export function listTransfers(status: string, transactionId?: number, offset = 0, limit = 20, filters: Filters = {}): TransferPage {
  if (status !== 'confirmed') return { items: [], total: 0 }
  const linked = transactions.filter(tx => tx.transfer_status === 'confirmed')
  const visible = new Set(applyFilters(linked, filters).map(tx => tx.id))
  const credits = new Map(linked.filter(tx => tx.amount > 0).map(tx => [tx.transaction_date, tx]))
  const leg = (tx: Transaction): TransferLeg => ({
    transaction_id: tx.id, account: tx.account, transaction_date: tx.transaction_date,
    amount: tx.amount, currency: tx.currency, description: tx.description,
  })
  const pairs: TransferPair[] = []
  for (const debit of linked) {
    if (debit.amount >= 0) continue
    const credit = credits.get(debit.transaction_date)
    if (!credit || (transactionId != null && debit.id !== transactionId && credit.id !== transactionId)) continue
    if (!visible.has(debit.id) && !visible.has(credit.id)) continue
    pairs.push({
      id: debit.id, status: 'confirmed', debit: leg(debit), credit: leg(credit),
      days_apart: 0, competing: false, account_reference: includesCI(credit.description, debit.account),
    })
  }
  return { items: pairs.slice(offset, offset + limit), total: pairs.length }
}

/** Applies a patch in place and returns the updated row, or null when unknown. */
export function patchTransaction(id: number, patch: TransactionPatch): Transaction | null {
  const idx = transactions.findIndex(t => t.id === id)
  if (idx === -1) return null

  const current = transactions[idx]
  const updated: Transaction = {
    ...current,
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    ...(patch.amount !== undefined ? { amount: cents(patch.amount) } : {}),
    ...(patch.tags !== undefined ? { tags: [...patch.tags] } : {}),
    ...(patch.merchant !== undefined ? { merchant: patch.merchant } : {}),
  }
  transactions = [...transactions.slice(0, idx), updated, ...transactions.slice(idx + 1)]
  return updated
}

// The synthetic owner has confirmed four bills. Their amounts and history still
// come from the editable demo ledger; only the owner's decisions are fixed.
function bill(merchant: string, annual = false) {
  const original = scenario.transactions.find(tx => tx.merchant === merchant)
  const account = scenario.accounts.find(a => a.name === original?.account)
  if (!original || !account) throw new Error(`Missing demo bill: ${merchant}`)
  const history = transactions.filter(tx =>
    tx.merchant === merchant && tx.account === account.name && tx.amount < 0 && tx.currency === account.currency,
  ).map(tx => ({
    transaction_id: tx.id, charged_on: tx.transaction_date, description: tx.description, amount: -tx.amount,
  }))
  const day = Number(original.transaction_date.slice(-2))
  const due = new Date(today.getFullYear(), today.getMonth(), day)
  if (day < today.getDate() || history[0]?.charged_on === isoDate(due)) due.setMonth(due.getMonth() + 1)
  return {
    name: annual || merchant === 'Telecom Aurora' ? original.description : merchant,
    match_text: merchant, account_id: account.id, currency: account.currency,
    interval_months: annual ? 12 : 1, anchor_date: original.transaction_date,
    amount: -original.amount, variable: false, reminder_days: annual ? INSURANCE_NOTICE_DAYS : null,
    next_date: isoDate(annual ? addDays(today, INSURANCE_NOTICE_DAYS) : due), history,
  } as const
}

export function recurringPayments(requestedMonth?: string): RecurringOverview {
  const saved = [
    { id: 1, ...bill('Streaming Nébula') }, { id: 2, ...bill('Telecom Aurora') },
    { id: 3, ...bill('Seguros Meridiano', true) }, { id: 4, ...bill('Gimnasio Impulso') },
  ]
  const first = saved.map(p => p.next_date).sort()[0]
  const month = requestedMonth ?? `${first.slice(0, 7)}-01`
  const [year, monthIndex] = month.split('-').map(Number)
  let annual = 0
  const series = saved.map((p): RecurringPayment => {
    const current = p.history[0]?.amount ?? p.amount
    const previous = p.history.find(row => row.amount !== current)?.amount
    const factor = 12 / p.interval_months
    const cost = cents(current * factor)
    annual += cost
    const due = dayInMonth(year, monthIndex - 1, Number(p.next_date.slice(-2)))
    const inCycle = p.interval_months === 1 || month.slice(5, 7) === p.next_date.slice(5, 7)
    return {
      ...p, status: 'active', current_amount: current, annual_cost: cost,
      due_in_month: inCycle && due >= p.next_date ? due : null,
      increase: previous !== undefined && previous < current
        ? { previous, current, annual_delta: cents((current - previous) * factor) } : null,
    }
  })
  return { today: isoDate(today), month, series, totals: [{ currency: 'EUR', annual: cents(annual), monthly: cents(annual / 12) }] }
}

export function recurringSuggestions(): RecurringSuggestion[] {
  const power = bill('Eléctrica Peninsular')
  if (power.history.length < 3) return []
  const prices = power.history.slice(0, 3).map(row => row.amount).sort((a, b) => a - b)
  return [{ ...power, suggestion_key: 'power', amount: prices[1], variable: true }]
}

// ─── Monthly category budgets ─────────────────────────────────────────────────

const currentMonth = isoDate(today).slice(0, 7)

function budgetCoverage(month: string) {
  const range = monthRange(month)
  const rows = applyFilters(transactions, range)
  let complete = month < currentMonth
  let missing = 0
  for (const account of scenario.accounts) {
    const history = transactions.filter(tx => tx.account === account.name && !tx.is_system)
    const first = history[history.length - 1]?.transaction_date
    if (!first || first > range.to) continue
    if (!rows.some(tx => tx.account === account.name)) missing++
    if (first > range.from || history[0].transaction_date < range.to) complete = false
  }
  return {
    complete: complete && missing === 0 && rows.length > 0, missing_accounts: missing,
    first_date: rows[rows.length - 1]?.transaction_date ?? null,
    last_date: rows[0]?.transaction_date ?? null,
    latest_date: transactions[0]?.transaction_date ?? null,
  }
}

export function budgets(month = currentMonth): BudgetOverview {
  const result: BudgetOverview = { month, alerts_enabled: false, groups: [] }
  if (!summaryMonths().months.slice(-3).includes(month)) return result
  const limits = new Map([['Groceries', month === currentMonth ? 400 : 450], ['Dining', 200], ['Entertainment', 150]])
  const actuals = byCategory({ ...monthRange(month), view: 'spending' })
  const categories = scenario.categories.flatMap((category): BudgetCategory[] => {
    const limit = limits.get(category.name)
    if (!limit) return []
    const spent = actuals.find(item => item.category_id === category.id)?.amount ?? 0
    return [{
      category_id: category.id, limit, spent, remaining: cents(limit - spent), used_pct: spent * 100 / limit,
      status: spent > limit ? 'over' : spent === limit ? 'reached' : spent * 100 > limit * 80 ? 'near' : 'under',
    }]
  })
  const limit = categories.reduce((total, item) => total + item.limit, 0)
  const spent = cents(categories.reduce((total, item) => total + (item.spent ?? 0), 0))
  result.groups.push({ ...budgetCoverage(month), currency: 'EUR', categories, spent, limit, remaining: cents(limit - spent) })
  return result
}

export function budgetSuggestions(month = currentMonth): BudgetSuggestion[] {
  const earlier = summaryMonths().months.filter(key => key < month && key < currentMonth).reverse()
  const selected = earlier.filter(key => budgetCoverage(key).complete).slice(0, 3)
  if (!selected.length) return []
  const skipped = earlier.indexOf(selected[selected.length - 1]) + 1 - selected.length
  const periods = selected.map(key => ({ month: key, rows: byCategory({ ...monthRange(key), view: 'spending' }) }))
  return scenario.categories.flatMap(category => {
    const history = periods.map(period => ({
      month: period.month, spent: period.rows.find(row => row.category_id === category.id)?.amount ?? 0,
    }))
    const amount = cents(history.reduce((total, item) => total + item.spent, 0) / history.length)
    return amount > 0 ? [{ category_id: category.id, amount, currency: 'EUR', history, skipped_months: skipped }] : []
  })
}

// ─── Aggregates ───────────────────────────────────────────────────────────────

export function overview(f: Filters): Overview {
  const rows = applyFilters(transactions, f)
  const expense = rows.filter(t => t.amount < 0).reduce((sum, t) => sum - t.amount, 0)
  const income = rows.filter(t => t.amount > 0).reduce((sum, t) => sum + t.amount, 0)

  const spendByCategory = new Map<string, number>()
  for (const t of rows) {
    if (t.amount >= 0) continue
    spendByCategory.set(t.category, (spendByCategory.get(t.category) ?? 0) - t.amount)
  }
  const top = [...spendByCategory.entries()].sort((a, b) => b[1] - a[1])[0]

  return {
    total_expense: cents(expense),
    total_income: cents(income),
    net: cents(income - expense),
    num_transactions: rows.length,
    excluded_transfers: f.view === 'spending' ? applyFilters(transactions, { ...f, view: 'cashflow' }).length - rows.length : 0,
    top_category: top ? { name: top[0], amount: cents(top[1]) } : null,
    currency: f.currency ?? 'EUR',
  }
}

/** Expenses only, grouped by category, biggest first (backend parity). */
export function byCategory(f: Filters): CategorySummary[] {
  const rows = applyFilters(transactions, f).filter(t => t.amount < 0)
  const acc = new Map<string, { amount: number; count: number }>()
  for (const t of rows) {
    const cur = acc.get(t.category) ?? { amount: 0, count: 0 }
    acc.set(t.category, { amount: cur.amount - t.amount, count: cur.count + 1 })
  }
  return [...acc.entries()]
    .map(([category, v]) => ({
      category,
      category_id: scenario.categories.find(c => c.name === category)?.id ?? 0,
      amount: cents(v.amount),
      count: v.count,
    }))
    .sort((a, b) => b.amount - a.amount)
}

/** Shared expense/income/net bucketing used by the month, day and account views. */
function bucket<K extends string>(
  filters: Filters,
  keyOf: (tx: Transaction) => K,
): Map<K, { expense: number; income: number }> {
  const acc = new Map<K, { expense: number; income: number }>()
  for (const t of applyFilters(transactions, { ...filters, view: 'cashflow' })) {
    const k = keyOf(t)
    const cur = acc.get(k) ?? { expense: 0, income: 0 }
    if (filters.view !== 'spending' || t.transfer_status !== 'confirmed') {
      if (t.amount < 0) cur.expense -= t.amount
      else cur.income += t.amount
    }
    acc.set(k, cur)
  }
  return acc
}

export function byMonth(f: Filters): MonthSummary[] {
  const acc = bucket(f, t => t.transaction_date.slice(0, 7))
  return [...acc.entries()]
    .map(([month, v]) => ({
      month,
      expense: cents(v.expense),
      income: cents(v.income),
      net: cents(v.income - v.expense),
    }))
    .sort((a, b) => a.month.localeCompare(b.month))
}

export function byDay(f: Filters): DaySummary[] {
  const acc = bucket(f, t => t.transaction_date)
  return [...acc.entries()]
    .map(([day, v]) => ({
      day,
      expense: cents(v.expense),
      income: cents(v.income),
      net: cents(v.income - v.expense),
    }))
    .sort((a, b) => a.day.localeCompare(b.day))
}

export function byAccount(f: Filters): AccountSummary[] {
  const acc = bucket(f, t => t.account)
  return [...acc.entries()]
    .map(([account, v]) => ({
      account,
      expense: cents(v.expense),
      income: cents(v.income),
      net: cents(v.income - v.expense),
      currency: 'EUR',
    }))
    .sort((a, b) => b.expense - a.expense)
}

/** Expenses only, grouped by merchant; rows without a merchant are dropped. */
export function byMerchant(f: Filters): MerchantSummary[] {
  const rows = applyFilters(transactions, f).filter(t => t.amount < 0 && t.merchant?.trim())
  const acc = new Map<string, { amount: number; count: number }>()
  for (const t of rows) {
    const key = t.merchant as string
    const cur = acc.get(key) ?? { amount: 0, count: 0 }
    acc.set(key, { amount: cur.amount - t.amount, count: cur.count + 1 })
  }
  return [...acc.entries()]
    .map(([merchant, v]) => ({ merchant, amount: cents(v.amount), count: v.count }))
    .sort((a, b) => b.amount - a.amount)
}

export function cashflow(f: Filters): CashflowSummary {
  const rows = applyFilters(transactions, f)
  const group = (predicate: (t: Transaction) => boolean, sign: 1 | -1) => {
    const acc = new Map<string, number>()
    for (const t of rows) {
      if (!predicate(t)) continue
      const key = t.category || 'Other'
      acc.set(key, (acc.get(key) ?? 0) + sign * t.amount)
    }
    return [...acc.entries()]
      .map(([category, amount]) => ({ category, amount: cents(amount) }))
      .sort((a, b) => b.amount - a.amount)
  }

  const income = group(t => t.amount > 0, 1)
  const expense = group(t => t.amount < 0, -1)

  return {
    income,
    expense,
    total_income: cents(income.reduce((a, b) => a + b.amount, 0)),
    total_expense: cents(expense.reduce((a, b) => a + b.amount, 0)),
    currency: 'EUR',
  }
}

/** Every month that has at least one transaction, ascending. */
export function summaryMonths(): SummaryMonths {
  const months = [...new Set(
    transactions.filter(t => !t.is_system).map(t => t.transaction_date.slice(0, 7)),
  )].sort()
  return { months, latest: months.length > 0 ? months[months.length - 1] : null }
}

// ─── Investments ──────────────────────────────────────────────────────────────

export function portfolio(): InvestmentPortfolio { return scenario.portfolio }
export function connections(): InvestmentConnection[] { return scenario.connections }
export function combinedOverview(): CombinedOverview { return scenario.combined }

// ─── Fidelity ESPP ────────────────────────────────────────────────────────────

export function esppKpis(): FidelityKpis { return scenario.espp.kpis }
export function esppEvolution(): FidelityEvolution { return scenario.espp.evolution }
export function esppLots(): FidelityLots { return scenario.espp.lots }
export function esppReminder(): FidelityReminderResponse { return scenario.espp.reminder }

// ─── Mortgage ─────────────────────────────────────────────────────────────────

export function mortgages() { return [scenario.mortgage.summary] }
export function mortgage() { return scenario.mortgage.detail }
export function mortgageOverview() { return scenario.mortgage.overview }
export function mortgageSchedule() { return scenario.mortgage.schedule }
export function mortgageCharts() { return scenario.mortgage.charts }
export function mortgageReconciliation() { return scenario.mortgage.reconciliation }
export function mortgageNetWorth() { return scenario.mortgage.netWorth }

/** Simulate a prepayment against the demo mortgage. Mirrors the backend delta:
 *  two schedules, one with the extra payment, and the difference between them. */
export function simulateMortgagePrepayment(req: MortgageSimulationRequest): MortgageSimulation {
  const m = scenario.mortgage.detail
  const terms = {
    principal: m.initial_principal,
    annualRatePct: m.rate_periods[0]?.fixed_rate ?? 0,
    termMonths: m.term_months,
    startDate: m.start_date,
    paymentDay: m.payment_day,
  }
  const existing: FixedSchedulePrepayment[] = m.prepayments.map(p => ({
    date: p.payment_date, amount: p.amount, mode: p.mode, fee: p.fee,
  }))

  const before = buildFixedSchedule({ ...terms, prepayments: existing })
  const after = buildFixedSchedule({
    ...terms,
    prepayments: [...existing, {
      date: req.payment_date, amount: req.amount, mode: req.mode, fee: req.fee ?? 0,
    }],
  })

  const round2 = (v: number) => Math.round(v * 100) / 100
  const monthEnd = monthRange(req.payment_date.slice(0, 7)).to
  const side = (rows: typeof before) => {
    const upcoming = rows.find(r => r.date > monthEnd)
    return {
      months: rows.length,
      end_date: rows[rows.length - 1]?.date ?? null,
      total_interest: round2(rows.reduce((s, r) => s + r.interest, 0)),
      total_paid: round2(rows.reduce((s, r) => s + r.payment + r.prepayment + r.fee, 0)),
      monthly_payment: upcoming?.payment ?? 0,
      next_payment_date: upcoming?.date ?? null,
    }
  }

  const b = side(before)
  const a = side(after)
  const interestSaved = round2(b.total_interest - a.total_interest)
  const fee = req.fee ?? 0
  const netSaving = round2(interestSaved - fee)

  // The cash stays committed for whatever is left of the loan after the payment.
  const remaining = after.filter(r => r.date > monthEnd)
  const years = remaining.length / 12
  const implied = req.amount > 0 && years > 0
    ? Math.round((interestSaved / req.amount / years) * 100 * 1000) / 1000
    : null

  const invested: MortgageBalancePoint[] = []
  let alternativeGain: number | null = null
  let worthIt: boolean | null = null
  if (req.alt_return_pct != null && years > 0) {
    const principal = round2(req.amount)
    const annualFactor = 1 + req.alt_return_pct / 100
    invested.push({ date: req.payment_date, balance: principal, projected: true })
    for (const [index, row] of remaining.entries()) {
      const balance = round2(principal * Math.pow(annualFactor, (index + 1) / 12))
      invested.push({ date: row.date, balance, projected: true })
    }
    alternativeGain = round2(invested[invested.length - 1].balance - principal)
    worthIt = netSaving >= alternativeGain
  }

  return {
    before: b,
    after: a,
    amount: round2(req.amount),
    fee: round2(fee),
    mode: req.mode,
    interest_saved: interestSaved,
    months_saved: Math.max(b.months - a.months, 0),
    payment_delta: round2(a.monthly_payment - b.monthly_payment),
    net_saving: netSaving,
    implied_annual_return: implied,
    alternative_gain: alternativeGain,
    worth_it: worthIt,
    balance_before: before.map(r => ({ date: r.date, balance: r.closing_balance, projected: false })),
    balance_after: after.map(r => ({ date: r.date, balance: r.closing_balance, projected: false })),
    balance_invested: invested,
  }
}
