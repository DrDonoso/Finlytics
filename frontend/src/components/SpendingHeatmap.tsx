import { useMemo, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router'
import type { DaySummary, GlobalFilters } from '../api/types'
import { useByDay } from '../api/queries'
import { errorMessage } from '../api/errors'
import { usePrivacy } from '../contexts/PrivacyContext'
import { formatDate, useT } from '../i18n'
import { formatMonth, monthRange } from '../utils'
import { addDays, isoDate } from '../utils/dates'
import { financeLink } from './FinanceNav'
import CardHeader from './CardHeader'
import Money from './Money'
import QueryFailure from './QueryFailure'

interface Props {
  globalFilters: GlobalFilters
  currency?: string
  onSelectPeriod: (from: string, to: string) => void
  onResetPeriod?: () => void
}

function cellsFor(data: DaySummary[], from: string, to: string) {
  const start = new Date(`${from}T12:00:00`)
  const end = new Date(`${to}T12:00:00`)
  const calendar = from.slice(0, 7) === to.slice(0, 7)
  const monthly = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth() >= 18
  const totals = new Map<string, number>()
  for (const row of data) {
    const key = monthly ? row.day.slice(0, 7) : row.day
    totals.set(key, (totals.get(key) ?? 0) + row.expense)
  }
  const cells: { key: string; date: Date; amount: number }[] = []
  let date = monthly ? new Date(start.getFullYear(), start.getMonth(), 1) : start
  while (date <= end) {
    const key = isoDate(date).slice(0, monthly ? 7 : 10)
    cells.push({ key, date, amount: totals.get(key) ?? 0 })
    date = monthly ? new Date(date.getFullYear(), date.getMonth() + 1, 1) : addDays(date, 1)
  }
  const max = cells.reduce((peak, cell) => Math.max(peak, cell.amount), 0)
  return { cells, calendar, monthly, max, offset: monthly ? start.getMonth() : (start.getDay() + 6) % 7 }
}

function intensity(amount: number, max: number) {
  if (!amount) return 0
  const ratio = amount / max
  return ratio < 0.2 ? 1 : ratio < 0.4 ? 2 : ratio < 0.7 ? 3 : 4
}

function Calendar({ data, from, to, globalFilters, currency, onSelectPeriod }: Props & { data: DaySummary[]; from: string; to: string }) {
  const { lang, locale, t, formatCurrency } = useT()
  const { hidden } = usePrivacy()
  const { cells, calendar, monthly, max, offset } = useMemo(() => cellsFor(data, from, to), [data, from, to])
  const [selected, setSelected] = useState<number | null>(null)
  const active = selected == null ? undefined : cells[selected]
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const month = new Intl.DateTimeFormat(locale, { month: 'short' })
  const longDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' })
  const step = calendar ? 7 : monthly ? 12 : 1
  const stride = calendar || monthly ? 1 : 7
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next: Record<string, number> = {
      ArrowDown: index + step, ArrowUp: index - step, ArrowRight: index + stride,
      ArrowLeft: index - stride, Home: 0, End: cells.length - 1,
    }
    const target = next[event.key]
    if (target == null) return
    event.preventDefault()
    if (!cells[target]) return
    event.currentTarget.parentElement?.querySelectorAll('button')[target]?.focus()
  }
  const columns = Math.ceil((offset + cells.length) / 7)
  const label = (key: string) => monthly ? formatMonth(key, locale) : formatDate(key, lang)
  const period = active && (monthly ? monthRange(active.key) : { from: active.key, to: active.key })
  const range = period && { from: period.from < from ? from : period.from, to: period.to > to ? to : period.to }
  return (
    <>
      <div className="heatmap-outer">
        <div className={`spending-calendar ${calendar ? 'calendar-days' : monthly ? 'calendar-months' : 'calendar-weeks'}`}
          role="group" aria-label={globalFilters.view === 'cashflow' ? t.transfers.byDay : t.heatmapTitle}
          style={calendar || monthly ? undefined : { gridTemplateColumns: `repeat(${columns}, minmax(24px, 1fr))` }}>
          {(calendar || monthly) && Array.from({ length: monthly ? 12 : 7 }, (_, i) => {
            const name = monthly ? month.format(new Date(2024, i, 1)) : weekday.format(new Date(2024, 0, i + 1))
            return <span aria-hidden="true" key={name} style={{ gridRow: 1, gridColumn: i + 1 }}>{name}</span>
          })}
          {!calendar && !monthly && cells.map((cell, i) => {
            if (i > 0 && cell.date.getDate() !== 1) return null
            const column = Math.floor((i + offset) / 7) + 1
            if (column === 1 && i > 0) return null
            return <span key={`month-${cell.key}`} style={{ gridRow: 1, gridColumn: column }}>{month.format(cell.date)}</span>
          })}
          {cells.map((cell, index) => {
            const text = calendar ? longDate.format(cell.date) : label(cell.key)
            const pos = index + offset
            const gridColumn = calendar ? pos % 7 + 1 : monthly ? pos % 12 + 1 : Math.floor(pos / 7) + 1
            const gridRow = 2 + (calendar ? Math.floor(pos / 7) : monthly ? Math.floor(pos / 12) : pos % 7)
            return (
              <button type="button" key={cell.key} style={{ gridRow, gridColumn }}
                className={`hm-cell hm-cell--${intensity(cell.amount, max)}`}
                tabIndex={index === (selected ?? 0) ? 0 : -1}
                aria-label={hidden ? text : `${text} · ${formatCurrency(cell.amount, currency)}`}
                aria-pressed={selected === index}
                onFocus={() => setSelected(index)} onKeyDown={event => move(event, index)}
                onClick={() => setSelected(index)}>
                {calendar ? cell.date.getDate() : monthly && (!index || cell.date.getMonth() === 0) ? cell.date.getFullYear() : null}
              </button>
            )
          })}
        </div>
      </div>
      <div className="heatmap-caption">
        <div className="heatmap-legend" aria-hidden="true">
          {t.heatmapLess}
          {[0, 1, 2, 3, 4].map(n => <span key={n} className={`hm-cell hm-cell--${n}`} />)}
          {t.heatmapMore}
        </div>
        {active && range ? (
          <div className="selected-day">
            <span role="status">{label(active.key)} · <Money value={active.amount} currency={currency} /></span>
            {(range.from !== from || range.to !== to) && (
              <button type="button" className="card-link" onClick={() => onSelectPeriod(range.from, range.to)}>
                {t.btnFilters}: {label(active.key)}
              </button>
            )}
            <Link className="card-link" to={financeLink('/transactions', {
              ...globalFilters, ...range, day: undefined,
            })}>{t.heatmapSelected(label(active.key))}</Link>
          </div>
        ) : <p className="coverage-note">{t.heatmapInstructions}</p>}
      </div>
    </>
  )
}

export default function SpendingHeatmap({ globalFilters, currency, onSelectPeriod, onResetPeriod }: Props) {
  const { t } = useT()
  const { from, to, account_id, category_id, tags, flow, merchant } = globalFilters
  const query = useByDay({
    view: globalFilters.view,
    from: from || undefined, to: to || undefined, account_id, category_id,
    tags: tags.length ? tags : undefined, flow, merchant,
  })
  const data = query.data ?? []
  const start = from || data[0]?.day
  const end = to || data[data.length - 1]?.day
  return (
    <div className="card heatmap-card">
      <CardHeader title={globalFilters.view === 'cashflow' ? t.transfers.byDay : t.heatmapTitle} action={onResetPeriod && (
        <button type="button" className="card-link" onClick={onResetPeriod}>{t.heatmapZoomOut}</button>
      )} />
      {query.isPending ? <p>{t.loading}</p> : query.error ? (
        <QueryFailure message={errorMessage(query.error, t)} retry={query.refetch} />
      ) : start && end && data.some(d => d.expense > 0) ? (
        <Calendar key={`${start}:${end}`} data={data} from={start} to={end}
          globalFilters={globalFilters} currency={currency} onSelectPeriod={onSelectPeriod} />
      ) : <p>{globalFilters.view === 'cashflow' ? t.transfers.noOutflows : t.heatmapEmpty}</p>}
    </div>
  )
}
