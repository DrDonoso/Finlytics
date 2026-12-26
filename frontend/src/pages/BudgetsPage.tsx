import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { putBudgetAlerts } from '../api/client'
import { errorMessage } from '../api/errors'
import { queryKeys, useBudgets, useCategories } from '../api/queries'
import type { BudgetGroup, Category } from '../api/types'
import BudgetEditor from '../components/BudgetEditor'
import CardHeader from '../components/CardHeader'
import FinanceNav, { financeLink } from '../components/FinanceNav'
import Money, { Percent } from '../components/Money'
import MonthPicker from '../components/MonthPicker'
import QueryFailure from '../components/QueryFailure'
import {
  IconAlert, IconBell, IconChevronRight, IconDining, IconLightbulb, IconPencil,
  IconPlayCircle, IconStore, IconTag,
} from '../components/icons'
import { IS_DEMO } from '../demo/config'
import { useToday } from '../hooks/useToday'
import { categoryLabel, formatDate, useT } from '../i18n'
import { monthRange } from '../utils'
import { isoDate } from '../utils/dates'

function Balance({ value, currency }: { value: number | null; currency: string }) {
  const { t: { budgets: b } } = useT()
  if (value === null) return <>—</>
  if (value === 0) return <>{b.reached}</>
  return <>{value > 0 ? b.left : b.over} <Money value={Math.abs(value)} currency={currency} /></>
}

function CategoryIcon({ name }: { name: string }) {
  const Icon = name === 'Groceries' ? IconStore : name === 'Dining' ? IconDining
    : name === 'Entertainment' ? IconPlayCircle : IconTag
  return <span className="budget-symbol"><Icon size={21} /></span>
}

function CurrencyBudget({ group, month, categories, onEdit }: {
  group: BudgetGroup
  month: string
  categories: Map<number, Category & { label: string }>
  onEdit: (id: number) => void
}) {
  const { t, lang, formatPercent } = useT()
  const b = t.budgets
  const { currency, first_date: first, last_date: last } = group
  const over = group.categories.filter(row => row.status === 'over').length
  return (
    <section className="budget-group">
      <div className="budget-overview">
        <div>
          <CardHeader title={<>{b.heading} <span className="budget-code">{currency}</span></>} />
          <div className="budget-total">
            <Money value={group.spent} currency={currency} className="budget-spent" />
            <span>{b.of} <Money value={group.limit} currency={currency} /></span>
          </div>
        </div>
        <div className="budget-balance">
          {group.remaining != null && (
            <strong className={group.remaining < 0 ? 'expense' : 'income'}>
              <Balance value={group.remaining} currency={currency} />
            </strong>
          )}
          {over > 0 && <span className="budget-over-count"><IconAlert /> {b.overspent(over)}</span>}
        </div>
      </div>
      <div className="budget-coverage">
        {first && last ? b.dates(formatDate(first, lang), formatDate(last, lang)) : b.noData}
        {!group.complete && <span className="budget-partial">{b.partial}</span>}
        {group.missing_accounts > 0 && <span>{b.missing(group.missing_accounts)}</span>}
        {group.latest_date && group.latest_date !== last && <span>{b.latest(formatDate(group.latest_date, lang))}</span>}
      </div>
      <ul className="budget-list">
        {group.categories.map(row => {
          const category = categories.get(row.category_id)
          const name = category?.label ?? `${t.filterCategory} ${row.category_id}`
          const href = financeLink('/transactions', {
            ...monthRange(month), category_id: row.category_id, tags: [], flow: 'expense', currency, exclude_system: true,
            view: 'spending',
          })
          return (
            <li key={row.category_id} className="budget-row" data-state={row.status}>
              <Link className="budget-name" to={href}>
                <CategoryIcon name={category?.name ?? ''} />
                {name}<IconChevronRight size={15} /><span className="sr-only">{t.btnViewTransactions}</span>
              </Link>
              <div className="budget-meter">
                <div>
                  <span><Money value={row.spent} currency={currency} /> {b.of} <Money value={row.limit} currency={currency} /></span>
                  <Percent value={row.used_pct} decimals={2} minDecimals={0} />
                </div>
                {row.used_pct != null && (
                  <progress max={100} value={Math.min(100, row.used_pct)} aria-label={name}
                    aria-valuetext={formatPercent(row.used_pct, { decimals: 2, minDecimals: 0 })} />
                )}
              </div>
              <div className="budget-result">
                <span><Balance value={row.remaining} currency={currency} /></span>
                {!IS_DEMO && (
                  <button type="button" className="card-link" aria-label={`${b.edit}: ${name}`} onClick={() => onEdit(row.category_id)}>
                    <IconPencil />
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default function BudgetsPage() {
  const { t, lang } = useT()
  const b = t.budgets
  const [params, setParams] = useSearchParams()
  const requested = params.get('month')
  const today = useToday()
  const month = requested && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(requested) ? requested : isoDate(today).slice(0, 7)
  const overview = useBudgets(month)
  const categories = useCategories()
  const client = useQueryClient()
  const [editor, setEditor] = useState<{ month: string; category?: number } | null>(null)
  const data = overview.data
  const failure = overview.error ?? categories.error
  const labels = new Map(categories.data?.map(c => [c.id, {
    ...c, label: categoryLabel(c.name, lang, c.name_es ? { [c.name]: c.name_es } : undefined),
  }]))

  function refresh() {
    void client.invalidateQueries({ queryKey: queryKeys.notifications, exact: true })
    return client.invalidateQueries({ queryKey: queryKeys.budgets })
  }

  const alerts = useMutation({ mutationFn: (enabled: boolean) => putBudgetAlerts(enabled), onSuccess: refresh })

  function selectMonth(value: string) {
    const next = new URLSearchParams(params)
    next.set('month', value)
    setParams(next, { replace: true })
  }

  return (
    <main className="dashboard budgets-page">
      <div className="page-heading">
        <h1>{b.title}</h1>
        <div className="dashboard-header-actions">
          <MonthPicker value={month} onChange={selectMonth} min="1000-01" max="9999-12" />
          <button type="button" className="btn-primary" disabled={!!failure || !data || !categories.data}
            onClick={() => setEditor({ month })}>
            {IS_DEMO ? <><IconLightbulb />{b.suggestions}</> : <><IconPencil />{data?.groups.length ? b.edit : b.add}</>}
          </button>
        </div>
      </div>
      <FinanceNav />
      {failure ? (
        <QueryFailure message={errorMessage(failure, t)} retry={() => { void overview.refetch(); void categories.refetch() }} />
      ) : !data || !categories.data ? (
        <div className="skeleton summary-loading" role="status">{t.loading}</div>
      ) : (
        <div className="card budget-card">
          {data.groups.length === 0 && (
            <div className="budget-empty">
              <CardHeader title={b.empty} />
              {!IS_DEMO && <p>{b.start}</p>}
            </div>
          )}
          {data.groups.map(group => (
            <CurrencyBudget key={group.currency} month={month} group={group} categories={labels}
              onEdit={category => setEditor({ month, category })} />
          ))}
          {!IS_DEMO && (
            <div className="budget-alerts">
              <IconBell size={19} />
              <label htmlFor="budget-alerts">{b.alerts}</label>
              <input type="checkbox" id="budget-alerts" disabled={alerts.isPending}
                checked={alerts.isPending ? alerts.variables : data.alerts_enabled}
                onChange={event => alerts.mutate(event.target.checked)} />
              {alerts.error && <p role="alert" className="import-error">{errorMessage(alerts.error, t)}</p>}
            </div>
          )}
        </div>
      )}
      {editor?.month === month && data && categories.data && (
        <BudgetEditor initialId={editor.category} data={data} categories={[...labels.values()]}
          onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void refresh() }} />
      )}
    </main>
  )
}
