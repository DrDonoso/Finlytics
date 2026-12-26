import { NavLink, useLocation } from 'react-router'
import type { GlobalFilters, SummaryParams, TransactionsViewFilters, TransferStatus } from '../api/types'
import { IS_DEMO } from '../demo/config'
import { useIsCompactNav } from '../hooks/useMediaQuery'
import { serializeFilters } from '../hooks/useUrlFilters'
import { useT } from '../i18n'

export function transferLink(status: TransferStatus, transactionId?: number, scope?: SummaryParams) {
  const params = serializeFilters({
    from: scope?.day ?? scope?.from ?? '', to: scope?.day ?? scope?.to ?? '',
    account_id: scope?.account_id, category_id: scope?.category_id, flow: scope?.flow,
    tags: scope?.tags ?? [], merchant: scope?.merchant,
  }, { from: '', to: '' })
  params.set('transfers', status)
  if (transactionId != null) params.set('transfer_tx', String(transactionId))
  return `/transactions?${params}`
}

export function financeLink(path: '/transactions' | '/finances' | '/analytics', filters: TransactionsViewFilters) {
  const { from, to, day, account_id, category_id, flow, tags, merchant } = filters
  const params = serializeFilters({
    from: day || from, to: day || to, account_id, category_id, tags, flow, view: filters.view,
    currency: path === '/transactions' ? filters.currency : undefined,
    exclude_system: path === '/transactions' ? filters.exclude_system : undefined,
    merchant: path === '/analytics' ? undefined : merchant,
  }, { from: '', to: '' })
  // Keep explicit dates even when they happen to match today's default.
  params.set('from', day || from)
  params.set('to', day || to)
  return `${path}?${params}`
}

export default function FinanceNav({ filters }: { filters?: GlobalFilters }) {
  const { t } = useT()
  const location = useLocation()
  const compact = useIsCompactNav()
  if (!compact) return null
  const destinations = [
    ['/finances', t.navSummary],
    ['/transactions', t.navTransactions],
    ['/analytics', t.navAnalytics],
  ] as const
  return (
    <nav className="finance-tabs" aria-label={t.navFinances}>
      {destinations.map(([path, title]) => (
        <NavLink key={path} to={location.pathname === path ? location : filters ? financeLink(path, filters) : path}>{title}</NavLink>
      ))}
      <NavLink to={location.pathname === '/budgets' ? location : '/budgets'}>{t.budgets.title}</NavLink>
      <NavLink to={location.pathname === '/subscriptions' ? location : '/subscriptions'}>{t.bills.shortNav}</NavLink>
      {!IS_DEMO && <NavLink to="/statements">{t.navStatements}</NavLink>}
    </nav>
  )
}
