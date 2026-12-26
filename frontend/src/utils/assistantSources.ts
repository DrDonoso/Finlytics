import type { AssistantToolCall } from '../api/types'
import { isIsoDate } from '../hooks/useUrlFilters'

const filtersByTool: Record<string, string[]> = {
  get_spending_summary: ['category_id', 'merchant', 'flow'],
  get_spending_by_category: ['merchant'],
  get_spending_by_month: ['category_id', 'flow'],
  get_spending_by_merchant: ['category_id'],
  get_cashflow: ['category_id'],
  search_transactions: ['category_id', 'merchant', 'description', 'amount_min', 'amount_max', 'flow', 'limit'],
}

interface Source {
  from: string
  to: string
  url: string
}

// Build local ledger links only from known, complete audit arguments, never from answer text.
export function ledgerSources(call: AssistantToolCall): Source[] | null {
  const comparison = call.name === 'compare_periods'
  if (!call.ok || (!comparison && !Object.keys(filtersByTool).includes(call.name))) return []
  let data: unknown
  try {
    data = JSON.parse(call.arguments)
  } catch {
    // The server truncates long audit entries; a partial query would show unrelated figures.
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const args: Record<string, unknown> = Object.fromEntries(Object.entries(data))
  const allowed = comparison
    ? ['account_id', 'period_a_from', 'period_a_to', 'period_b_from', 'period_b_to']
    : ['account_id', 'from_date', 'to_date', 'tags', ...filtersByTool[call.name]]
  if (Object.keys(args).some(key => key !== 'view' && !allowed.includes(key))) return null
  const view = args.view ?? (call.name === 'get_cashflow' || call.name === 'search_transactions' ? 'cashflow' : 'spending')
  if (view !== 'spending' && view !== 'cashflow') return null
  const params = new URLSearchParams()
  for (const key of ['account_id', 'category_id']) {
    const value = args[key]
    if (value == null) continue
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return null
    params.set(key, String(value))
  }
  for (const [key, target] of [['amount_min', 'min'], ['amount_max', 'max']]) {
    const value = args[key]
    if (value == null) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
    params.set(target, String(value))
  }
  for (const [key, target] of [['description', 'q'], ['merchant', 'merchant']]) {
    const value = args[key]
    if (value == null) continue
    if (typeof value !== 'string') return null
    if (value.trim()) params.set(target, value.trim())
  }
  if (args.tags != null) {
    if (!Array.isArray(args.tags)) return null
    for (const tag of args.tags) {
      if (typeof tag !== 'string' || !tag.trim()) return null
      params.append('tag', tag.trim())
    }
  }
  if (args.flow != null) {
    if (args.flow !== 'income' && args.flow !== 'expense') return null
    params.set('flow', args.flow)
  }
  if (comparison || call.name === 'get_spending_by_category' || call.name === 'get_spending_by_merchant') {
    params.set('flow', 'expense')
  }
  const ranges = comparison ? [['period_a_from', 'period_a_to'], ['period_b_from', 'period_b_to']] : [['from_date', 'to_date']]
  const links: Source[] = []
  for (const [start, end] of ranges) {
    const from = args[start] ?? ''
    const to = args[end] ?? ''
    if (typeof from !== 'string' || typeof to !== 'string' || (comparison && (!from || !to))) return null
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to)) || (from && to && from > to)) return null
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    params.set('view', view)
    params.set('exclude_system', 'true')
    const url = `/transactions?${params}`
    if (!links.some(link => link.url === url)) links.push({ from, to, url })
  }
  return links
}
