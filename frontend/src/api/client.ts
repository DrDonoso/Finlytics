import type {
  Account, Category, Tag, TransactionPage, Overview,
  CategorySummary, MonthSummary, DaySummary, AccountSummary, ImportResult,
  PreviewResponse, ConfirmRequest,
  TransactionsParams, SummaryParams, MonthSummaryParams,
  Transaction, TransactionPatch, CashflowSummary, CategoryPatch,
  TransferDecision, TransferPage, TransferParams, TransferStatus,
  AuthStatus, AuthUser, BackupDocument, BackupExportSelection, BackupImportSummary,
  Rule, RuleInput, RulePatch,
  StatementMonth, StatementReminder, MerchantSummary, StatementOriginal, InvestmentPlugin,
  InvestmentPortfolio, InvestmentConnection, ValidateAccountsResponse,
  FidelityKpis, FidelityEvolution, FidelityLots,
  FidelityImportPreview, FidelityImportConfirmResult, FidelityReminderResponse,
  CombinedOverview, SummaryMonths, AppVersion, NotificationOut,
  NotificationChannelOut, TelegramChannelIn, TelegramTestIn, TelegramTestOut,
  NotificationPreference, PushConfig, PushSubscriptionPayload, PushTestResult,
  ImportSummarySettings, ImportSummarySettingsPayload, ImportSummaryJob,
  AccountCreatePayload,
  AssistantConversation, AssistantConversationDetail, AssistantStatus,
  AssistantStreamEvent, AssistantSuggestions,
  AssistantSettings, AssistantSettingsPayload, AssistantUsage,
  Mortgage, MortgageInput, MortgageSummary, MortgageOverview, MortgageSchedule,
  MortgageCharts, MortgageReconciliation, MortgagePrepayment, MortgagePrepaymentInput,
  MortgageSimulation, MortgageSimulationRequest, MortgageNetWorth, EuriborSeries,
  MortgagePaymentCandidates, WhatsNewState,
  BudgetLimit, BudgetOverview, BudgetSuggestion,
  RecurringCreate, RecurringOverview, RecurringStatus, RecurringSuggestion, RecurringTerms,
} from './types'
import {
  mockGetAccounts, mockGetCategories, mockGetTags, mockGetTransactions,
  mockGetOverview, mockGetByCategory, mockGetByMonth,
  mockGetByAccount, mockPreviewImport, mockConfirmImport,
  mockUpdateTransaction, mockGetCashflow,
  mockCreateTag, mockUpdateTag, mockDeleteTag, mockUpdateCategory,
  mockCreateCategory,
  mockGetAuthStatus, mockSetupUser, mockLogin, mockLogout, mockGetMe,
  mockGetByMerchant, mockGetByDay, mockGetInvestmentPlugins,
  mockValidateIndexaToken, mockConnectPlugin, mockGetConnections,
  mockDisconnectConnection, mockGetInvestmentPortfolio, mockGetStatementReminder,
  mockGetNotifications, mockGetUnreadCount,
  mockMarkNotificationRead, mockMarkAllNotificationsRead, mockDismissNotification,
  mockGetNotificationChannels, mockCreateTelegramChannel,
  mockDeleteNotificationChannel, mockTestTelegramChannel,
  mockCreateAccount,
} from './mock'

const USE_MOCK = import.meta.env.VITE_USE_MOCK === '1'

// ─── 401 global handler ───────────────────────────────────────────────────────

let _on401: (() => void) | null = null

/** Register a callback invoked whenever any protected API call gets a 401 response. */
export function registerOn401Handler(fn: () => void): void {
  _on401 = fn
}

// ─── URL builder ─────────────────────────────────────────────────────────────

/** Builds a URL with query params. Arrays are serialised as repeated params.
 *  Special mapping: key 'tags' → URL param name 'tag' (backend uses ?tag=x&tag=y). */
function buildUrl(path: string, params?: Record<string, unknown>): string {
  const url = new URL(path, window.location.origin)
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue
      if (Array.isArray(v)) {
        const urlKey = k === 'tags' ? 'tag' : k
        for (const item of v) url.searchParams.append(urlKey, String(item))
      } else {
        url.searchParams.set(k, String(v))
      }
    }
  }
  return url.toString()
}

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...options })
  if (res.status === 401) {
    _on401?.()
    throw new Error('HTTP 401 Unauthorized')
  }
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} ${res.statusText}`), { status: res.status })
  return res.json() as Promise<T>
}

/** POST to an auth endpoint without triggering the global 401 handler.
 *  Attaches status to thrown errors so callers can branch on 401 / 409 / 429. */
async function authPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const data: { detail?: string } = await res.json().catch(() => ({}))
    // Retry-After accompanies a 429: without it you can only say "too many requests", not how long to wait.
    const retryAfterHeader = res.headers.get('Retry-After')
    const retryAfter = retryAfterHeader === null ? undefined : Number(retryAfterHeader)
    throw Object.assign(new Error(data.detail ?? `HTTP ${res.status}`), {
      status: res.status,
      retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined,
    })
  }
  return res.json() as Promise<T>
}

/** authPost for endpoints behind a session: a 401 there means the session has
 *  ended, so it goes through the global handler like any protected call. */
async function sessionPost<T>(path: string, body: unknown): Promise<T> {
  try {
    return await authPost<T>(path, body)
  } catch (err) {
    if ((err as { status?: number }).status === 401) _on401?.()
    throw err
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────
//
// No `catch { return mockX() }` on real requests: a failed call must surface as
// an error, not render invented figures as if they were the user's.

export async function getAccounts(): Promise<Account[]> {
  if (USE_MOCK) return mockGetAccounts()
  return apiFetch<Account[]>(buildUrl('/api/accounts'))
}

/** PATCH /api/accounts/{id} body { name } → updated account. (Name only; number immutable.) */
export async function patchAccount(id: number, name: string): Promise<Account> {
  return apiFetch<Account>(`/api/accounts/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

/** DELETE /api/accounts/{id} → { deleted: number }. Returns 404 if account not found. */
export async function deleteAccount(id: number): Promise<{ deleted: number }> {
  return apiFetch<{ deleted: number }>(`/api/accounts/${id}`, { method: 'DELETE' })
}

/** POST /api/accounts → 201, returns new Account.
 *  Uses raw fetch to surface 409 (duplicate name/IBAN) and 422 (balance without date). */
export async function createAccount(payload: AccountCreatePayload): Promise<Account> {
  if (USE_MOCK) return mockCreateAccount(payload)
  const res = await fetch('/api/accounts', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) {
    const data: { detail?: string } = await res.json().catch(() => ({}))
    throw Object.assign(new Error(data.detail ?? `HTTP ${res.status}`), { status: res.status })
  }
  return res.json() as Promise<Account>
}

export async function getCategories(): Promise<Category[]> {
  if (USE_MOCK) return mockGetCategories()
  return apiFetch<Category[]>(buildUrl('/api/categories'))
}

export async function getTags(): Promise<Tag[]> {
  if (USE_MOCK) return mockGetTags()
  return apiFetch<Tag[]>(buildUrl('/api/tags'))
}

export function getTransfers(params: TransferParams): Promise<TransferPage> {
  return apiFetch<TransferPage>(buildUrl('/api/transfers', params))
}

export function reviewTransfer(id: number, decision: TransferDecision) {
  return apiFetch<{ id: number; status: TransferStatus }>(`/api/transfers/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(decision),
  })
}

export async function getTransactions(params?: TransactionsParams): Promise<TransactionPage> {
  if (USE_MOCK) return mockGetTransactions(params)
  return apiFetch<TransactionPage>(buildUrl('/api/transactions', params as Record<string, unknown>))
}

const BUDGETS = '/api/budgets'

export function getBudgets(month: string): Promise<BudgetOverview> {
  return apiFetch(buildUrl(BUDGETS, { month }))
}

export function getBudgetSuggestions(month: string): Promise<BudgetSuggestion[]> {
  return apiFetch(buildUrl(`${BUDGETS}/suggestions`, { month }))
}

export function putBudgetLimit(month: string, category: number, limit: BudgetLimit) {
  return apiFetch<{ category_id: number }>(`${BUDGETS}/${month}/${category}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(limit),
  })
}

export function deleteBudgetLimit(month: string, category: number) {
  return apiFetch<{ category_id: number }>(`${BUDGETS}/${month}/${category}`, { method: 'DELETE' })
}

export function putBudgetAlerts(enabled: boolean) {
  return apiFetch<{ enabled: boolean }>(`${BUDGETS}/alerts`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
  })
}

const RECURRING = '/api/recurring-payments'

export function getRecurringPayments(month?: string): Promise<RecurringOverview> {
  return apiFetch(buildUrl(RECURRING, { month }))
}

export function getRecurringSuggestions(): Promise<RecurringSuggestion[]> {
  return apiFetch(`${RECURRING}/suggestions`)
}

function writeRecurring(path: string, method: 'POST' | 'PUT' | 'PATCH', body: object) {
  return apiFetch<{ id: number }>(RECURRING + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function createRecurringPayment(body: RecurringCreate) {
  return writeRecurring('', 'POST', body)
}

export function updateRecurringPayment(id: number, body: RecurringTerms) {
  return writeRecurring(`/${id}`, 'PUT', body)
}

export function setRecurringStatus(id: number, status: RecurringStatus) {
  return writeRecurring(`/${id}/status`, 'PATCH', { status })
}

export function dismissRecurringSuggestion(key: string) {
  return writeRecurring('/dismissals', 'POST', { suggestion_key: key })
}

export async function getOverview(params?: SummaryParams): Promise<Overview> {
  if (USE_MOCK) return mockGetOverview(params)
  return apiFetch<Overview>(buildUrl('/api/summary/overview', params as Record<string, unknown>))
}

export async function getByCategory(params?: SummaryParams): Promise<CategorySummary[]> {
  if (USE_MOCK) return mockGetByCategory(params)
  return apiFetch<CategorySummary[]>(buildUrl('/api/summary/by-category', params as Record<string, unknown>))
}

export async function getByMonth(params?: MonthSummaryParams): Promise<MonthSummary[]> {
  if (USE_MOCK) return mockGetByMonth(params)
  return apiFetch<MonthSummary[]>(buildUrl('/api/summary/by-month', params as Record<string, unknown>))
}

export async function getByAccount(params?: SummaryParams): Promise<AccountSummary[]> {
  if (USE_MOCK) return mockGetByAccount(params)
  return apiFetch<AccountSummary[]>(buildUrl('/api/summary/by-account', params as Record<string, unknown>))
}

export async function getByMerchant(params?: SummaryParams): Promise<MerchantSummary[]> {
  if (USE_MOCK) return mockGetByMerchant(params)
  return apiFetch<MerchantSummary[]>(buildUrl('/api/summary/by-merchant', params as Record<string, unknown>))
}

export async function getByDay(params?: MonthSummaryParams): Promise<DaySummary[]> {
  if (USE_MOCK) return mockGetByDay(params)
  return apiFetch<DaySummary[]>(buildUrl('/api/summary/by-day', params as Record<string, unknown>))
}

// ─── Two-step import ──────────────────────────────────────────────────────────

export async function previewImport(file: File, accountName?: string): Promise<PreviewResponse> {
  if (USE_MOCK) return mockPreviewImport(file, accountName ?? '')
  const form = new FormData()
  form.append('file', file)
  if (accountName) form.append('account_name', accountName)
  return apiFetch<PreviewResponse>('/api/imports/preview', { method: 'POST', body: form })
}

/** Check existing and repeated rows for one destination account before confirmation. */
export async function checkDuplicates(
  accountName: string,
  transactions: Array<{ transaction_date: string; amount: number; description: string; detail: string | null }>,
): Promise<{ is_duplicate: boolean[] }> {
  return apiFetch<{ is_duplicate: boolean[] }>('/api/imports/check-duplicates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account_name: accountName, transactions }),
  })
}

/** Call POST /api/imports/confirm — does NOT fall back to mock on real errors. */
export async function confirmImport(payload: ConfirmRequest): Promise<ImportResult> {
  if (USE_MOCK) return mockConfirmImport(payload)
  return apiFetch<ImportResult>('/api/imports/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

/** PATCH /api/transactions/{id} — does NOT fall back to mock on real errors.
 *  Returns 404 if missing, 409 on dedup collision. */
export async function updateTransaction(id: number, patch: TransactionPatch): Promise<Transaction> {
  if (USE_MOCK) return mockUpdateTransaction(id, patch)
  return apiFetch<Transaction>(`/api/transactions/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

export async function getCashflow(params?: SummaryParams): Promise<CashflowSummary> {
  if (USE_MOCK) return mockGetCashflow(params)
  return apiFetch<CashflowSummary>(buildUrl('/api/summary/cashflow', params as Record<string, unknown>))
}

// ─── Tag CRUD ─────────────────────────────────────────────────────────────────

export async function createTag(name: string, color: string): Promise<Tag> {
  if (USE_MOCK) return mockCreateTag(name, color)
  return apiFetch<Tag>('/api/tags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, color }),
  })
}

export async function updateTag(id: number, patch: { name?: string; color?: string; emoji?: string | null }): Promise<Tag> {
  if (USE_MOCK) return mockUpdateTag(id, patch)
  return apiFetch<Tag>(`/api/tags/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

export async function deleteTag(id: number): Promise<void> {
  if (USE_MOCK) return mockDeleteTag(id)
  const res = await fetch(`/api/tags/${id}`, { method: 'DELETE', credentials: 'same-origin' })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

export async function updateCategory(id: number, patch: CategoryPatch): Promise<Category> {
  if (USE_MOCK) return mockUpdateCategory(id, patch)
  return apiFetch<Category>(`/api/categories/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

export async function createCategory(name: string, color?: string): Promise<Category> {
  if (USE_MOCK) return mockCreateCategory(name, color)
  return apiFetch<Category>('/api/categories', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, ...(color ? { color } : {}) }),
  })
}

// ─── Rules CRUD ───────────────────────────────────────────────────────────────

/** GET /api/rules — returns all rules ordered by (priority, id). No mock fallback. */
export async function getRules(): Promise<Rule[]> {
  return apiFetch<Rule[]>('/api/rules')
}

/** POST /api/rules — surfaces backend 422 detail on validation failure. */
export async function createRule(input: RuleInput): Promise<Rule> {
  const res = await fetch('/api/rules', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) {
    const data: { detail?: unknown } = await res.json().catch(() => ({}))
    const msg = typeof data.detail === 'string'
      ? data.detail
      : Array.isArray(data.detail)
        ? (data.detail as Array<{ msg?: string }>).map(d => d.msg ?? String(d)).join('; ')
        : `HTTP ${res.status}`
    throw new Error(msg)
  }
  return res.json() as Promise<Rule>
}

/** PATCH /api/rules/{id} — surfaces backend 422 detail on validation failure. */
export async function updateRule(id: number, patch: RulePatch): Promise<Rule> {
  const res = await fetch(`/api/rules/${id}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) {
    const data: { detail?: unknown } = await res.json().catch(() => ({}))
    const msg = typeof data.detail === 'string'
      ? data.detail
      : Array.isArray(data.detail)
        ? (data.detail as Array<{ msg?: string }>).map(d => d.msg ?? String(d)).join('; ')
        : `HTTP ${res.status}`
    throw new Error(msg)
  }
  return res.json() as Promise<Rule>
}

/** DELETE /api/rules/{id} — returns 204 on success. */
export async function deleteRule(id: number): Promise<void> {
  const res = await fetch(`/api/rules/${id}`, { method: 'DELETE', credentials: 'same-origin' })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

// ─── Backup ───────────────────────────────────────────────────────────────────

/** GET /api/backup/export — returns backup JSON. Does NOT fall back to mock. */
export async function exportBackup(selection?: BackupExportSelection): Promise<BackupDocument> {
  const allSelected = selection
    ? Object.values(selection).every(Boolean)
    : true
  return apiFetch<BackupDocument>(
    buildUrl('/api/backup/export', selection && !allSelected ? selection as unknown as Record<string, unknown> : undefined),
  )
}

/** POST /api/backup/import — restores a backup. Does NOT fall back to mock. */
export async function importBackup(data: BackupDocument): Promise<BackupImportSummary> {
  return apiFetch<BackupImportSummary>('/api/backup/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

// ─── Statements ───────────────────────────────────────────────────────────────

/** GET /api/statements/months?account_id={id?} → months with transactions, sorted DESC by (year, month). */
export async function getStatementMonths(account_id?: number): Promise<StatementMonth[]> {
  return apiFetch<StatementMonth[]>(buildUrl('/api/statements/months', account_id !== undefined ? { account_id } : undefined))
}

/** GET /api/statements/reminder → previous completed month and accounts missing its statement. */
export async function getStatementReminder(): Promise<StatementReminder> {
  if (USE_MOCK) return mockGetStatementReminder()
  return apiFetch<StatementReminder>(buildUrl('/api/statements/reminder'))
}

/** GET /api/statements/originals?year={y}&month={m}&account_id={id?}
 *  Returns only statements with a stored original PDF. */
export async function getStatementOriginals(year: number, month: number, accountId?: number): Promise<StatementOriginal[]> {
  return apiFetch<StatementOriginal[]>(buildUrl('/api/statements/originals', { year, month, ...(accountId !== undefined ? { account_id: accountId } : {}) }))
}

/** GET /api/statements/original/{importRunId} → PDF as attachment.
 *  Uses authenticated fetch+blob+objectURL to trigger a browser download. */
export async function downloadStatementOriginal(importRunId: number, filename: string): Promise<void> {
  const res = await fetch(`/api/statements/original/${importRunId}`, { credentials: 'same-origin' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/** DELETE /api/statements/month?year={y}&month={m}&account_id={id?} → { deleted: number }. */
export async function deleteStatementMonth(year: number, month: number, account_id?: number): Promise<{ deleted: number }> {
  return apiFetch<{ deleted: number }>(
    buildUrl('/api/statements/month', { year, month, ...(account_id !== undefined ? { account_id } : {}) }),
    { method: 'DELETE' },
  )
}

// ─── Rules preview / apply ────────────────────────────────────────────────────

/** POST /api/rules/preview — counts current transactions the rule would match. */
export async function previewRule(payload: RuleInput): Promise<{ count: number }> {
  return apiFetch<{ count: number }>('/api/rules/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

/** POST /api/rules/apply — applies the rule to all matching current transactions. */
export async function applyRule(payload: RuleInput): Promise<{ applied: number }> {
  return apiFetch<{ applied: number }>('/api/rules/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export async function getAuthStatus(): Promise<AuthStatus> {
  if (USE_MOCK) return mockGetAuthStatus()
  return apiFetch<AuthStatus>(buildUrl('/api/auth/status'))
}

export async function setupUser(username: string, password: string): Promise<AuthUser> {
  if (USE_MOCK) return mockSetupUser(username, password)
  return authPost<AuthUser>('/api/auth/setup', { username, password })
}

export async function login(username: string, password: string, remember = false): Promise<AuthUser> {
  if (USE_MOCK) return mockLogin(username, password)
  return authPost<AuthUser>('/api/auth/login', { username, password, remember })
}

export async function logout(): Promise<void> {
  if (USE_MOCK) return mockLogout()
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
}

export async function getMe(): Promise<AuthUser> {
  if (USE_MOCK) return mockGetMe()
  return apiFetch<AuthUser>(buildUrl('/api/auth/me'))
}

/** Signs out every other device; this one gets a fresh session cookie. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await sessionPost('/api/auth/password', {
    current_password: currentPassword,
    new_password: newPassword,
  })
}

export async function logoutOtherSessions(): Promise<void> {
  await sessionPost('/api/auth/logout-others', {})
}

// ─── Investments ──────────────────────────────────────────────────────────────

export async function getInvestmentPlugins(): Promise<InvestmentPlugin[]> {
  if (USE_MOCK) return mockGetInvestmentPlugins()
  return apiFetch<InvestmentPlugin[]>(buildUrl('/api/investments/plugins'))
}

/** POST /api/investments/connections/validate — verifies token and returns discovered accounts.
 *  400 = invalid token; 503 = network/config error. */
export async function validateIndexaToken(token: string): Promise<ValidateAccountsResponse> {
  if (USE_MOCK) return mockValidateIndexaToken(token)
  const res = await fetch('/api/investments/connections/validate', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) {
    const data: { detail?: string } = await res.json().catch(() => ({}))
    throw Object.assign(new Error(data.detail ?? `HTTP ${res.status}`), { status: res.status })
  }
  return res.json() as Promise<ValidateAccountsResponse>
}

/** POST /api/investments/connections — stores selected accounts; returns ConnectionOut[]. */
export async function connectPlugin(token: string, accountNumbers: string[]): Promise<InvestmentConnection[]> {
  if (USE_MOCK) return mockConnectPlugin(token, accountNumbers)
  return apiFetch<InvestmentConnection[]>('/api/investments/connections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, account_numbers: accountNumbers }),
  })
}

/** GET /api/investments/connections — all active connections for the current user. */
export async function getConnections(): Promise<InvestmentConnection[]> {
  if (USE_MOCK) return mockGetConnections()
  return apiFetch<InvestmentConnection[]>(buildUrl('/api/investments/connections'))
}

/** DELETE /api/investments/connections/{id} — hard-deletes connection + encrypted token. */
export async function disconnectConnection(id: number): Promise<void> {
  if (USE_MOCK) return mockDisconnectConnection(id)
  const res = await fetch(`/api/investments/connections/${id}`, { method: 'DELETE', credentials: 'same-origin' })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

/** GET /api/investments/portfolio — aggregated portfolio for all active connections. */
export async function getInvestmentPortfolio(): Promise<InvestmentPortfolio> {
  if (USE_MOCK) return mockGetInvestmentPortfolio()
  return apiFetch<InvestmentPortfolio>(buildUrl('/api/investments/portfolio'))
}

// ─── Fidelity ESPP ────────────────────────────────────────────────────────────

/** GET /api/investments/fidelity/kpis — KPI summary for the MSFT ESPP portfolio. */
export async function getFidelityKpis(): Promise<FidelityKpis> {
  return apiFetch<FidelityKpis>(buildUrl('/api/investments/fidelity/kpis'))
}

/** GET /api/investments/fidelity/evolution — time-series: portfolio value + contributions. */
export async function getFidelityEvolution(): Promise<FidelityEvolution> {
  return apiFetch<FidelityEvolution>(buildUrl('/api/investments/fidelity/evolution'))
}

/** GET /api/investments/fidelity/lots — all purchase lots, ordered by purchase_date DESC. */
export async function getFidelityLots(): Promise<FidelityLots> {
  return apiFetch<FidelityLots>(buildUrl('/api/investments/fidelity/lots'))
}

/** POST /api/investments/fidelity/import/preview — parse CSV and return new lots (not yet persisted). */
export async function fidelityImportPreview(file: File): Promise<FidelityImportPreview> {
  return fidelityUpload<FidelityImportPreview>('/api/investments/fidelity/import/preview', file)
}

/** POST /api/investments/fidelity/import/confirm — re-send the file to persist new lots. */
export async function fidelityImportConfirm(file: File): Promise<FidelityImportConfirmResult> {
  return fidelityUpload<FidelityImportConfirmResult>('/api/investments/fidelity/import/confirm', file)
}

async function fidelityUpload<T>(path: string, file: File): Promise<T> {
  const form = new FormData()
  form.append('file', file)
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  })
  if (res.status === 401) {
    _on401?.()
    throw new Error('HTTP 401 Unauthorized')
  }
  if (!res.ok) {
    const body: { detail?: unknown } = await res.json().catch(() => ({}))
    const detail = body.detail
    const fallback = `HTTP ${res.status} ${res.statusText}`
    if (detail && typeof detail === 'object') {
      const message = 'message' in detail && typeof detail.message === 'string' ? detail.message : fallback
      const code = 'code' in detail && typeof detail.code === 'string' ? detail.code : undefined
      throw Object.assign(new Error(message), { code, status: res.status })
    }
    throw new Error(typeof detail === 'string' ? detail : fallback)
  }
  return res.json() as Promise<T>
}

/** GET /api/investments/fidelity/reminder — ESPP upload reminder status.
 *  Always returns 200; overdue=false when no connection. Fails silently (caller ignores errors). */
export async function getFidelityReminder(): Promise<FidelityReminderResponse> {
  return apiFetch<FidelityReminderResponse>(buildUrl('/api/investments/fidelity/reminder'))
}

/** GET /api/investments/combined-overview — consolidated overview across all providers. */
export async function getCombinedOverview(): Promise<CombinedOverview> {
  return apiFetch<CombinedOverview>(buildUrl('/api/investments/combined-overview'))
}

export async function getOverviewMonths(): Promise<SummaryMonths> {
  return apiFetch<SummaryMonths>(buildUrl('/api/summary/months'))
}

/** GET /api/version → { version, commit, built_at }.
 *  Fails silently — callers fall back to the frontend build version. */
export async function getAppVersion(): Promise<AppVersion> {
  return apiFetch<AppVersion>('/api/version')
}

/** GET /api/whats-new → the ids of the notes the user has read. */
export async function getWhatsNew(): Promise<WhatsNewState> {
  return apiFetch<WhatsNewState>('/api/whats-new')
}

/** POST /api/whats-new/seen — marks notes as read (the API takes up to 500 ids). */
export async function markWhatsNewSeen(ids: string[]): Promise<WhatsNewState> {
  return apiFetch<WhatsNewState>('/api/whats-new/seen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
}

// ─── Notifications ────────────────────────────────────────────────────────────

/** GET /api/notifications — full notification list (excludes dismissed+resolved; sorted warning→info, newest first). */
export async function getNotifications(): Promise<NotificationOut[]> {
  if (USE_MOCK) return mockGetNotifications()
  return apiFetch<NotificationOut[]>('/api/notifications')
}

/** GET /api/notifications/unread-count — cheap, poll-safe badge count. */
export async function getUnreadCount(): Promise<{ count: number }> {
  if (USE_MOCK) return mockGetUnreadCount()
  return apiFetch<{ count: number }>('/api/notifications/unread-count')
}

/** POST /api/notifications/{id}/read — mark one notification read (204). */
export async function markNotificationRead(id: number): Promise<void> {
  if (USE_MOCK) return mockMarkNotificationRead(id)
  const res = await fetch(`/api/notifications/${id}/read`, { method: 'POST', credentials: 'same-origin' })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

/** POST /api/notifications/read-all — mark all unread notifications read. */
export async function markAllNotificationsRead(): Promise<{ updated: number }> {
  if (USE_MOCK) return mockMarkAllNotificationsRead()
  return apiFetch<{ updated: number }>('/api/notifications/read-all', { method: 'POST' })
}

/** POST /api/notifications/{id}/dismiss — dismiss one notification (204). */
export async function dismissNotification(id: number): Promise<void> {
  if (USE_MOCK) return mockDismissNotification(id)
  const res = await fetch(`/api/notifications/${id}/dismiss`, { method: 'POST', credentials: 'same-origin' })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

// ─── Notification channels ────────────────────────────────────────────────────

/** GET /api/notifications/channels → list of configured notification channels (no secrets). */
export async function getNotificationChannels(): Promise<NotificationChannelOut[]> {
  if (USE_MOCK) return mockGetNotificationChannels()
  return apiFetch<NotificationChannelOut[]>('/api/notifications/channels')
}

export async function getImportSummarySettings(): Promise<ImportSummarySettings> {
  return apiFetch<ImportSummarySettings>('/api/notifications/import-summary-settings')
}

export async function putImportSummarySettings(body: ImportSummarySettingsPayload): Promise<ImportSummarySettings> {
  return apiFetch<ImportSummarySettings>('/api/notifications/import-summary-settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export async function getImportSummaries(): Promise<ImportSummaryJob[]> {
  return apiFetch<ImportSummaryJob[]>('/api/notifications/import-summaries')
}

export async function retryImportSummary(id: number, acknowledgeUncertain = false): Promise<ImportSummaryJob> {
  return apiFetch<ImportSummaryJob>(`/api/notifications/import-summaries/${id}/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acknowledge_uncertain: acknowledgeUncertain }),
  })
}

/** POST /api/notifications/channels (body TelegramChannelIn) → 201 NotificationChannelOut.
 *  400 = bad token (server Telegram getMe failed); 503 = encryption key not configured. */
export async function createTelegramChannel(body: TelegramChannelIn): Promise<NotificationChannelOut> {
  if (USE_MOCK) return mockCreateTelegramChannel(body)
  const res = await fetch('/api/notifications/channels', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) {
    const data: { detail?: string } = await res.json().catch(() => ({}))
    throw Object.assign(new Error(data.detail ?? `HTTP ${res.status}`), { status: res.status })
  }
  return res.json() as Promise<NotificationChannelOut>
}

/** DELETE /api/notifications/channels/{id} → 204 (404 if not owned). */
export async function deleteNotificationChannel(id: number): Promise<void> {
  if (USE_MOCK) return mockDeleteNotificationChannel(id)
  const res = await fetch(`/api/notifications/channels/${id}`, { method: 'DELETE', credentials: 'same-origin' })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

/** POST /api/notifications/channels/telegram/test (body TelegramTestIn) → TelegramTestOut.
 *  Both creds → tests those creds; neither → tests stored channel; only one → 400. */
export async function testTelegramChannel(body: TelegramTestIn): Promise<TelegramTestOut> {
  if (USE_MOCK) return mockTestTelegramChannel(body)
  return apiFetch<TelegramTestOut>('/api/notifications/channels/telegram/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** GET /api/notifications/preferences → every alert type, with whether push and Telegram send it. */
export async function getNotificationPreferences(): Promise<NotificationPreference[]> {
  return apiFetch<NotificationPreference[]>('/api/notifications/preferences')
}

export async function patchNotificationPreference(body: NotificationPreference): Promise<NotificationPreference[]> {
  return apiFetch<NotificationPreference[]>('/api/notifications/preferences', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// ─── Push notifications ───────────────────────────────────────────────────────

/** GET /api/push → the key browsers subscribe with (null: the server cannot send them). */
export async function getPushConfig(): Promise<PushConfig> {
  return apiFetch<PushConfig>('/api/push')
}

/** A write to /api/push whose answer has no body; the server's `detail` becomes the message. */
async function pushWrite(path: string, method: 'PUT' | 'POST', body: unknown): Promise<void> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) {
    const data: { detail?: unknown } = await res.json().catch(() => ({}))
    const detail = typeof data.detail === 'string' ? data.detail : `HTTP ${res.status}`
    throw Object.assign(new Error(detail), { status: res.status })
  }
}

/** PUT /api/push/subscription → 204. Registers this device for the signed-in session. */
export async function putPushSubscription(body: PushSubscriptionPayload): Promise<void> {
  return pushWrite('/api/push/subscription', 'PUT', body)
}

/** POST /api/push/unsubscribe → 204. Stops this device's notifications. */
export async function unsubscribePush(endpoint: string): Promise<void> {
  return pushWrite('/api/push/unsubscribe', 'POST', { endpoint })
}

/** POST /api/push/test → whether the device's push service accepted a test notification. */
export async function testPush(endpoint: string): Promise<PushTestResult> {
  return apiFetch<PushTestResult>('/api/push/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  })
}

// ─── Finance assistant ────────────────────────────────────────────────────────
//
// Deliberately no mock fallback anywhere below. A `catch { return mockGetX() }`
// here would answer a question about the user's money with invented figures,
// which is the one failure mode this feature cannot have.

/** GET /api/assistant/status → whether the assistant is usable on this instance. */
export async function getAssistantStatus(): Promise<AssistantStatus> {
  return apiFetch<AssistantStatus>('/api/assistant/status')
}

/** GET /api/assistant/suggestions → starter prompts as i18n keys. */
export async function getAssistantSuggestions(): Promise<AssistantSuggestions> {
  return apiFetch<AssistantSuggestions>('/api/assistant/suggestions')
}

/** GET /api/assistant/settings → overrides plus the values in force. */
export async function getAssistantSettings(): Promise<AssistantSettings> {
  return apiFetch<AssistantSettings>('/api/assistant/settings')
}

/** PUT /api/assistant/settings → replaces the overrides.
 *  A null field clears that override so the shipped default applies again. */
export async function putAssistantSettings(
  body: AssistantSettingsPayload,
): Promise<AssistantSettings> {
  const res = await fetch('/api/assistant/settings', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) {
    const data: { detail?: unknown } = await res.json().catch(() => ({}))
    const detail = typeof data.detail === 'string' ? data.detail : `HTTP ${res.status}`
    throw Object.assign(new Error(detail), { status: res.status })
  }
  return res.json() as Promise<AssistantSettings>
}

/** GET /api/assistant/usage → token totals and the daily series. */
export async function getAssistantUsage(): Promise<AssistantUsage> {
  return apiFetch<AssistantUsage>('/api/assistant/usage')
}

/** GET /api/assistant/conversations → thread list, most recently active first. */
export async function getAssistantConversations(): Promise<AssistantConversation[]> {
  return apiFetch<AssistantConversation[]>('/api/assistant/conversations')
}

/** POST /api/assistant/conversations → 201, a new empty thread. */
export async function createAssistantConversation(): Promise<AssistantConversation> {
  return apiFetch<AssistantConversation>('/api/assistant/conversations', { method: 'POST' })
}

/** GET /api/assistant/conversations/{id} → thread with its full message history. */
export async function getAssistantConversation(id: number): Promise<AssistantConversationDetail> {
  return apiFetch<AssistantConversationDetail>(`/api/assistant/conversations/${id}`)
}

/** DELETE /api/assistant/conversations/{id} → 204. */
export async function deleteAssistantConversation(id: number): Promise<void> {
  const res = await fetch(`/api/assistant/conversations/${id}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  })
  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

/** Split an SSE buffer into complete frames, returning the unterminated remainder.
 *  A chunk boundary can land mid-frame, so anything after the last blank line has
 *  to be carried over rather than parsed. */
function splitSseFrames(buffer: string): { frames: string[]; rest: string } {
  const parts = buffer.split('\n\n')
  return { frames: parts.slice(0, -1), rest: parts[parts.length - 1] ?? '' }
}

/** Parse one SSE frame into a typed event, or null when it is not one we know. */
function parseSseFrame(frame: string): AssistantStreamEvent | null {
  let event = ''
  const dataLines: string[] = []
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
  }
  if (!event || dataLines.length === 0) return null
  try {
    const payload = JSON.parse(dataLines.join('\n')) as Record<string, never>
    return { type: event, ...payload } as AssistantStreamEvent
  } catch {
    return null
  }
}

/**
 * POST /api/assistant/conversations/{id}/messages — ask a question, stream the answer.
 *
 * Uses fetch + a ReadableStream reader rather than EventSource, which cannot
 * POST and so cannot carry the message body.
 *
 * `onEvent` fires for every frame as it arrives. Pass an AbortSignal to let the
 * user stop a long answer; aborting resolves normally rather than throwing,
 * since a deliberate cancel is not an error.
 */
export async function streamAssistantMessage(
  conversationId: number,
  content: string,
  onEvent: (event: AssistantStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/assistant/conversations/${conversationId}/messages`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
    signal,
  })

  if (res.status === 401) { _on401?.(); throw new Error('HTTP 401 Unauthorized') }
  if (!res.ok) {
    const data: { detail?: string } = await res.json().catch(() => ({}))
    throw Object.assign(new Error(data.detail ?? `HTTP ${res.status}`), { status: res.status })
  }
  if (!res.body) throw new Error('The assistant response carried no body.')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const { frames, rest } = splitSseFrames(buffer)
      buffer = rest
      for (const frame of frames) {
        const parsed = parseSseFrame(frame)
        if (parsed) onEvent(parsed)
      }
    }
    // A stream that ends without a trailing blank line still owes us its last frame.
    const trailing = parseSseFrame(buffer)
    if (trailing) onEvent(trailing)
  } catch (err) {
    if (signal?.aborted) return
    throw err
  } finally {
    reader.releaseLock()
  }
}

// ─── Mortgage ─────────────────────────────────────────────────────────────────

/** GET /api/mortgages — list with live KPIs. */
export async function getMortgages(): Promise<MortgageSummary[]> {
  return apiFetch<MortgageSummary[]>(buildUrl('/api/mortgages'))
}

/** GET /api/mortgages/{id} — full configuration (tranches, bonuses, prepayments). */
export async function getMortgage(id: number): Promise<Mortgage> {
  return apiFetch<Mortgage>(buildUrl(`/api/mortgages/${id}`))
}

/** POST /api/mortgages — create a mortgage. */
export async function createMortgage(body: MortgageInput): Promise<Mortgage> {
  return apiFetch<Mortgage>('/api/mortgages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** PUT /api/mortgages/{id} — replace the configuration. */
export async function updateMortgage(id: number, body: MortgageInput): Promise<Mortgage> {
  return apiFetch<Mortgage>(`/api/mortgages/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** DELETE /api/mortgages/{id} — remove the mortgage and every child row. */
export async function deleteMortgage(id: number): Promise<void> {
  const res = await fetch(`/api/mortgages/${id}`, { method: 'DELETE', credentials: 'same-origin' })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`)
}

/** GET /api/mortgages/{id}/overview — KPI payload. */
export async function getMortgageOverview(id: number): Promise<MortgageOverview> {
  return apiFetch<MortgageOverview>(buildUrl(`/api/mortgages/${id}/overview`))
}

/** GET /api/mortgages/{id}/schedule — amortization table. */
export async function getMortgageSchedule(
  id: number,
  granularity: 'month' | 'year' = 'year',
): Promise<MortgageSchedule> {
  return apiFetch<MortgageSchedule>(buildUrl(`/api/mortgages/${id}/schedule`, { granularity }))
}

/** GET /api/mortgages/{id}/charts — balance curve + yearly principal/interest split. */
export async function getMortgageCharts(id: number): Promise<MortgageCharts> {
  return apiFetch<MortgageCharts>(buildUrl(`/api/mortgages/${id}/charts`))
}

/** GET /api/mortgages/{id}/reconciliation — expected vs actually charged. */
export async function getMortgageReconciliation(
  id: number,
  months = 24,
): Promise<MortgageReconciliation> {
  return apiFetch<MortgageReconciliation>(
    buildUrl(`/api/mortgages/${id}/reconciliation`, { months }),
  )
}

/** POST /api/mortgages/{id}/prepayments — register an overpayment. */
export async function createMortgagePrepayment(
  id: number,
  body: MortgagePrepaymentInput,
): Promise<MortgagePrepayment> {
  return apiFetch<MortgagePrepayment>(`/api/mortgages/${id}/prepayments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** DELETE /api/mortgages/{id}/prepayments/{prepaymentId}. */
export async function deleteMortgagePrepayment(id: number, prepaymentId: number): Promise<void> {
  const res = await fetch(`/api/mortgages/${id}/prepayments/${prepaymentId}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`)
}

/** POST /api/mortgages/{id}/simulate — preview a prepayment; persists nothing. */
export async function simulateMortgagePrepayment(
  id: number,
  body: MortgageSimulationRequest,
): Promise<MortgageSimulation> {
  return apiFetch<MortgageSimulation>(`/api/mortgages/${id}/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** GET /api/mortgages/euribor — cached index series for the chart. */
export async function getEuriborSeries(): Promise<EuriborSeries> {
  return apiFetch<EuriborSeries>(buildUrl('/api/mortgages/euribor'))
}

/** GET /api/mortgages/net-worth — mortgage contribution to the net-worth KPI.
 *  An unused module already answers zeros; a failure throws so the Dashboard can
 *  flag the figure as partial instead of silently dropping the debt from it. */
export async function getMortgageNetWorth(): Promise<MortgageNetWorth> {
  return apiFetch<MortgageNetWorth>(buildUrl('/api/mortgages/net-worth'))
}

/** GET /api/mortgages/payment-candidates — recurring charges that look like an
 *  instalment. Suggestion only; nothing is linked server-side. */
export async function getMortgagePaymentCandidates(
  amount?: number,
): Promise<MortgagePaymentCandidates> {
  return apiFetch<MortgagePaymentCandidates>(
    buildUrl('/api/mortgages/payment-candidates', { amount }),
  )
}
