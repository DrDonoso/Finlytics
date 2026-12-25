import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { createRecurringPayment, dismissRecurringSuggestion, setRecurringStatus, updateRecurringPayment } from '../api/client'
import { errorMessage } from '../api/errors'
import { queryKeys, useAccounts, useRecurringPayments, useRecurringSuggestions } from '../api/queries'
import type { RecurringCreate, RecurringOverview, RecurringPayment, RecurringStatus, RecurringSuggestion, RecurringTerms } from '../api/types'
import CardHeader from '../components/CardHeader'
import FinanceNav from '../components/FinanceNav'
import { IconBell, IconChevronLeft, IconChevronRight, IconPlus, IconTrendingUp } from '../components/icons'
import Money from '../components/Money'
import PriceChange from '../components/PriceChange'
import QueryFailure from '../components/QueryFailure'
import { PaymentEvidence, PaymentForm, PaymentHistory } from '../components/RecurringPaymentDialogs'
import { useToast } from '../contexts/ToastContext'
import { IS_DEMO } from '../demo/config'
import { isIsoDate } from '../hooks/useUrlFilters'
import { formatDate, useT } from '../i18n'
import { formatMonth } from '../utils'
import { isoDate } from '../utils/dates'

type Change =
  | { kind: 'create'; terms: RecurringCreate }
  | { kind: 'edit'; id: number; terms: RecurringTerms }
  | { kind: 'status'; id: number; status: RecurringStatus }
  | { kind: 'dismiss'; key: string }

function save(change: Change) {
  switch (change.kind) {
    case 'create': return createRecurringPayment(change.terms)
    case 'edit': return updateRecurringPayment(change.id, change.terms)
    case 'status': return setRecurringStatus(change.id, change.status)
    case 'dismiss': return dismissRecurringSuggestion(change.key)
  }
}

interface CalendarProps {
  data: RecurringOverview
  loading: boolean
  accountName: (id: number) => string
  openHistory: (id: number) => void
  selectMonth: (month: string) => void
}

function Calendar({ data, loading, accountName, openHistory, selectMonth }: CalendarProps) {
  const { t, locale, formatNumber } = useT()
  const b = t.bills
  const [year, month] = data.month.split('-').map(Number)
  const monthName = new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(year, month - 1, 1))
  const upcoming = data.series.flatMap(payment => payment.due_in_month ? [{ payment, due: payment.due_in_month }] : [])
    .sort((left, right) => left.due.localeCompare(right.due))
  const move = (by: number) => selectMonth(isoDate(new Date(year, month - 1 + by, 1)).slice(0, 7))
  return (
    <section className="card bill-calendar" aria-busy={loading}>
      <CardHeader title={b.upcoming} action={!IS_DEMO && (
        <Link className="card-link" to="/settings/notifications"><IconBell size={17} />{b.alerts}</Link>
      )} />
      <div className="bill-month">
        <button type="button" aria-label={t.stmtsPrev} disabled={loading || data.month.slice(0, 7) <= data.today.slice(0, 7)} onClick={() => move(-1)}>
          <IconChevronLeft />
        </button>
        <strong aria-live="polite">{formatMonth(data.month, locale)}</strong>
        <button type="button" aria-label={t.stmtsNext} disabled={loading} onClick={() => move(1)}><IconChevronRight /></button>
      </div>
      {upcoming.length === 0 && <p className="bill-muted">{b.emptyMonth}</p>}
      <ol className="bill-agenda">
        {upcoming.map(({ payment: p, due }) => {
          const days = (Date.parse(due) - Date.parse(data.today)) / 86_400_000
          const soon = due === p.next_date && p.reminder_days !== null && days <= p.reminder_days
          return (
            <li key={p.id}>
              <button type="button" className={soon ? 'bill-event soon' : 'bill-event'} onClick={() => openHistory(p.id)}>
                <time dateTime={due}><strong>{due.slice(-2)}</strong>{monthName}</time>
                <span className="bill-identity">
                  <strong>{p.name}</strong>
                  <span>{b.intervals[p.interval_months]} · {accountName(p.account_id)}</span>
                  {soon && <span className="bill-soon"><IconBell size={14} />{b.renewalIn(days, formatNumber(days, { decimals: 0 }))}</span>}
                </span>
                <span className="bill-charge">
                  <Money value={p.current_amount} currency={p.currency} />
                  {p.variable && <small>{b.estimated}</small>}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
      <p className="bill-muted">{b.forecastNote}</p>
    </section>
  )
}

function Forecast({ data, openHistory }: Pick<CalendarProps, 'data' | 'openHistory'>) {
  const { t: { bills: b } } = useT()
  const rises = data.series.filter(p => p.increase)
  return (
    <div className="bill-forecast">
      <section className="card bill-hero">
        <CardHeader title={b.annual} />
        {data.totals.map(total => (
          <div className="bill-total" key={total.currency}>
            <Money value={total.annual} currency={total.currency} className="bill-annual" />
            <div>{b.monthly}<Money value={total.monthly} currency={total.currency} /></div>
          </div>
        ))}
      </section>
      {rises.length > 0 && (
        <section className="card bill-rises">
          <CardHeader title={<><IconTrendingUp size={20} />{b.priceIncrease}</>} />
          {rises.map(p => p.increase && (
            <div key={p.id} className="bill-rise">
              <strong>{p.name}</strong> · {b.intervals[p.interval_months]}
              <PriceChange change={p.increase} currency={p.currency} />
              <button type="button" className="card-link" onClick={() => openHistory(p.id)}>
                {b.viewHistory}<IconChevronRight size={15} />
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}

export default function SubscriptionsPage() {
  const { t, lang } = useT()
  const b = t.bills
  const client = useQueryClient()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const month = `${params.get('month')}-01`
  const overview = useRecurringPayments(isIsoDate(month) ? month : undefined)
  const suggestions = useRecurringSuggestions()
  const accounts = useAccounts()
  const [editor, setEditor] = useState<{ initial?: RecurringPayment | RecurringSuggestion } | null>(null)
  const data = overview.data
  const selected = data?.series.find(item => String(item.id) === params.get('series'))
  const accountName = (id: number) => accounts.data?.find(account => account.id === id)?.name ?? '—'

  function setParam(key: string, value?: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.recurring })
  const write = useMutation({
    mutationFn: save,
    onSuccess: (_, change) => {
      setEditor(null)
      if (selected) setParam('series')
      void refresh()
      void client.invalidateQueries({ queryKey: queryKeys.notifications, exact: true })
      toast(change.kind === 'dismiss' ? b.dismissed : b.saved)
    },
    onError: error => {
      if ('status' in error && error.status === 409) void refresh()
    },
  })
  const { isPending: pending, error } = write
  const httpStatus = error && 'status' in error ? error.status : null
  const writeError = !error ? null : httpStatus === 409 ? b.conflict : httpStatus === 422 ? b.invalidTerms : errorMessage(error, t)
  const openHistory = (id: number) => { write.reset(); setParam('series', String(id)) }
  const openForm = (initial?: RecurringPayment | RecurringSuggestion) => { write.reset(); setEditor({ initial }) }
  const loadError = overview.error ?? accounts.error

  function submit(terms: RecurringTerms) {
    const initial = editor?.initial
    if (initial && 'id' in initial) write.mutate({ kind: 'edit', id: initial.id, terms })
    else write.mutate({ kind: 'create', terms: { ...terms, suggestion_key: initial?.suggestion_key } })
  }

  return (
    <main className="dashboard bills-page">
      <div className="page-heading">
        <h1>{b.title}</h1>
        {!IS_DEMO && accounts.data && (accounts.data.length ? (
          <button type="button" className="btn-primary" disabled={!data || pending} onClick={() => openForm()}>
            <IconPlus size={18} />{b.add}
          </button>
        ) : <Link to="/settings/accounts" className="card-link">{t.accountsCreateBtn}</Link>)}
      </div>
      <FinanceNav />
      {loadError ? (
        <QueryFailure message={errorMessage(loadError, t)} retry={() => { void overview.refetch(); void accounts.refetch() }} />
      ) : !data || !accounts.data ? (
        <div className="skeleton summary-loading" role="status">{t.loading}</div>
      ) : (
        <>
          {data.totals.length ? (
            <div className="bill-top">
              <Forecast data={data} openHistory={openHistory} />
              <Calendar data={data} loading={overview.isPlaceholderData} accountName={accountName} openHistory={openHistory} selectMonth={value => setParam('month', value)} />
            </div>
          ) : <p className="card">{accounts.data.length ? b.noActive : t.accountsEmpty}</p>}
          {data.series.length > 0 && (
            <section className="card">
              <CardHeader title={b.payments} />
              <ul className="bill-list">
                {data.series.map(p => {
                  const last = p.history[0]
                  const action = IS_DEMO || p.status === 'ended' ? b.viewHistory : b.manage
                  return (
                    <li key={p.id} className="bill-row">
                      <div className="bill-identity">
                        <strong>{p.name}</strong>
                        <span>{b.intervals[p.interval_months]} · {accountName(p.account_id)}</span>
                        {p.status !== 'active' && <span>{p.status === 'paused' ? b.paused : b.ended}</span>}
                      </div>
                      <div><small>{b.last}</small>{last ? <>
                        {formatDate(last.charged_on, lang)}<Money value={last.amount} currency={p.currency} />
                      </> : '—'}</div>
                      <div><small>{b.next}{p.variable && ` · ${b.estimated}`}</small>{p.next_date ? <>
                        {formatDate(p.next_date, lang)}<Money value={p.current_amount} currency={p.currency} />
                      </> : '—'}</div>
                      <div><small>{b.annualCost}</small><Money value={p.annual_cost} currency={p.currency} /></div>
                      <button type="button" className="card-link" aria-label={`${action}: ${p.name}`} onClick={() => openHistory(p.id)}>
                        {action}<IconChevronRight size={15} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          <section className="card">
            <CardHeader title={b.suggestions} />
            {suggestions.error ? <QueryFailure message={errorMessage(suggestions.error, t)} retry={suggestions.refetch} />
              : suggestions.isPending ? <p role="status">{t.loading}</p>
              : suggestions.data.length === 0 ? <p className="bill-muted">{b.noSuggestions}</p> : (
                <>
                  <p className="bill-muted">{b.suggestionNote}</p>
                  <ul className="bill-list">
                    {suggestions.data.map(s => (
                      <li key={s.suggestion_key} className="bill-suggestion">
                        <div className="bill-identity">
                          <strong>{s.name}</strong>
                          <span>{b.intervals[s.interval_months]} · {accountName(s.account_id)} · {b.next}: {formatDate(s.next_date, lang)}</span>
                        </div>
                        <span className="bill-charge">
                          <Money value={s.amount} currency={s.currency} />
                          {s.variable && <small>{b.estimated}</small>}
                        </span>
                        {IS_DEMO ? (
                          <details><summary>{b.evidence}</summary><PaymentEvidence payment={s} /></details>
                        ) : (
                          <div className="dashboard-header-actions">
                            <button type="button" className="card-link" disabled={pending} onClick={() => write.mutate({ kind: 'dismiss', key: s.suggestion_key })}>{b.dismiss}</button>
                            <button type="button" className="btn-secondary" disabled={pending} onClick={() => openForm(s)}>{b.review}</button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            {writeError && !editor && !selected && <p role="alert" className="import-error">{writeError}</p>}
          </section>
          {selected && (
            <PaymentHistory
              payment={selected} account={accountName(selected.account_id)} pending={pending} error={editor ? null : writeError}
              onClose={() => { write.reset(); setParam('series') }} onEdit={() => openForm(selected)}
              onStatus={status => write.mutate({ kind: 'status', status, id: selected.id })}
            />
          )}
          {!IS_DEMO && editor && (
            <PaymentForm
              initial={editor.initial} accounts={accounts.data} today={data.today} pending={pending} error={writeError}
              onClose={() => { write.reset(); setEditor(null) }} onSave={submit}
            />
          )}
        </>
      )}
    </main>
  )
}
