import type { ReactNode } from 'react'
import { useOverview, useStatementReminder } from '../api/queries'
import type { Overview, SummaryParams } from '../api/types'
import { useT } from '../i18n'
import { formatMonth, monthRange } from '../utils'
import { computeDelta, previousCalendarMonth, savingsRate } from '../utils/comparison'
import CardHeader from './CardHeader'
import Money, { Percent } from './Money'
import { PeriodLabel } from './PeriodFields'
import QueryFailure from './QueryFailure'
import { TrendArrow } from './icons'

interface Props {
  overview: Overview
  params: SummaryParams
  hasPrevious?: boolean
  action?: ReactNode
}

export default function KpiCards({ overview, params, hasPrevious = true, action }: Props) {
  const { t, formatNumber, locale } = useT()
  const { from = '', to = '', day, account_id } = params
  const month = from.slice(0, 7)
  const wholeMonth = !day && from.endsWith('-01') && to === monthRange(month).to
  const prior = wholeMonth ? previousCalendarMonth(from) : null
  const reminder = useStatementReminder()
  const pending = reminder.data
  const missingMonth = pending?.year && pending.month
    ? `${pending.year}-${String(pending.month).padStart(2, '0')}` : null
  const partial = wholeMonth && pending && (missingMonth === month || missingMonth === prior?.from.slice(0, 7))
    && pending.missing_account_ids.some(id => account_id == null || account_id === id)
  const compare = !!prior && hasPrevious && reminder.isSuccess && !partial
  const baseline = useOverview({ ...params, ...prior }, { enabled: compare })
  const previous = compare && baseline.isSuccess ? baseline.data : undefined
  const comparison = prior && t.dashboardComparison(formatMonth(prior.from.slice(0, 7), locale, true))
  const rate = savingsRate(overview)
  const priorRate = previous && savingsRate(previous)
  const delta = previous?.num_transactions && overview.num_transactions
    ? computeDelta(overview.net, previous.net) : null
  const shift = rate != null && priorRate != null ? rate - priorRate : null
  const { currency } = overview
  return (
    <div className="card period-summary">
      <CardHeader title={wholeMonth ? t.dashboardNetMonth(formatMonth(month, locale))
        : <>{t.kpiCurrentNet} · <PeriodLabel from={day || from} to={day || to} /></>} action={action} />
      <div className="period-balance">
        <Money className="period-net" value={overview.net} signed currency={currency} />
        {delta && comparison && (
          <span className={`period-delta${delta.abs < 0 ? ' decrease' : delta.abs > 0 ? ' increase' : ''}`}>
            <TrendArrow value={delta.abs} />
            <Money value={delta.abs} signed currency={currency} /> {comparison}
          </span>
        )}
      </div>
      <dl className="period-values">
        <div><dt>{t.legendIncome}</dt><dd><Money value={overview.total_income} className="income" currency={currency} /></dd></div>
        <div><dt>{t.legendExpense}</dt><dd><Money value={overview.total_expense} className="expense" currency={currency} /></dd></div>
        <div>
          <dt>{t.kpiSavingsRate}</dt>
          <dd>
            <Percent value={rate} />
            {shift != null && comparison && (
              <small>{t.savingsChange(formatNumber(shift, { signed: true, decimals: 1 }))} {comparison}</small>
            )}
          </dd>
        </div>
      </dl>
      {partial && <p className="coverage-note" role="status">{t.dashboardPartialPeriod}</p>}
      {wholeMonth && (reminder.error || (compare && baseline.error)) && (
        <QueryFailure message={t.dashboardComparisonError} retry={reminder.error ? reminder.refetch : baseline.refetch} />
      )}
    </div>
  )
}
