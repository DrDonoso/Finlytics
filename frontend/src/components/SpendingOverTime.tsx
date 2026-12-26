import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer,
} from 'recharts'
import type { DaySummary, LedgerView, MonthSummary } from '../api/types'
import { ledgerLabels, useT } from '../i18n'
import { IconAlert, IconLoading, IconChartBar } from './icons'

interface Props {
  view?: LedgerView
  data: MonthSummary[] | DaySummary[]
  currency?: string
  daily: boolean
  loading: boolean
  error: string | null
  selectedFlow?: 'expense' | 'income'
  onFlowClick: (flow: 'expense' | 'income' | undefined) => void
}

function shortMonth(ym: string, locale: string): string {
  const [year, month] = ym.split('-')
  const date = new Date(Number(year), Number(month) - 1, 1)
  return date.toLocaleDateString(locale, { month: 'short', year: '2-digit' })
}

export default function SpendingOverTime({ data, view, daily, currency, loading, error, selectedFlow, onFlowClick }: Props) {
  const { t, locale, formatCurrency, formatCompactCurrency } = useT()
  const labels = ledgerLabels(t, view)
  const dayLabel = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
  const chartData = data.map(d => ({
    ...d, period: 'day' in d ? dayLabel.format(new Date(`${d.day}T12:00:00`)) : shortMonth(d.month, locale),
  }))

  function handleBarClick(flow: 'expense' | 'income') {
    onFlowClick(selectedFlow === flow ? undefined : flow)
  }

  return (
    <div className="card overtime-card">
      <h2 className="card-title">{daily ? t.chartByDay : t.chartOverTime}</h2>

      {error && (
        <div className="state-box error">
          <IconAlert size={18} />
          <span>{error}</span>
        </div>
      )}

      {!error && loading && (
        <div className="state-box">
          <IconLoading size={18} />
          <span>{t.loading}</span>
        </div>
      )}

      {!error && !loading && chartData.length === 0 && (
        <div className="state-box">
          <IconChartBar size={18} />
          <span>{t.noDataPeriod}</span>
        </div>
      )}

      {!error && !loading && chartData.length > 0 && (
        <ResponsiveContainer width="100%" height="100%" minHeight={260} className="activity-chart">
          <BarChart data={chartData} margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
            <XAxis
              dataKey="period"
              tick={{ fontSize: 12, fill: 'var(--text-muted)' as string }}
            />
            <YAxis
              tickFormatter={v => formatCompactCurrency(Number(v), currency)}
              tick={{ fontSize: 12, fill: 'var(--text-muted)' as string }}
              axisLine={false}
              tickLine={false}
              width="auto"
            />
            <Tooltip
              contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8 }}
              labelStyle={{ color: 'var(--text)' }}
              itemStyle={{ color: 'var(--text)' }}
              formatter={value => formatCurrency(Number(value), currency)}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar
              dataKey="expense"
              name={labels.expense}
              fill="var(--expense-fill)"
              radius={[4, 4, 0, 0]}
              maxBarSize={60}
              cursor="pointer"
              fillOpacity={selectedFlow === 'income' ? 0.3 : 1}
              onClick={() => handleBarClick('expense')}
            />
            <Bar
              dataKey="income"
              name={labels.income}
              fill="var(--income-fill)"
              radius={[4, 4, 0, 0]}
              maxBarSize={60}
              cursor="pointer"
              fillOpacity={selectedFlow === 'expense' ? 0.3 : 1}
              onClick={() => handleBarClick('income')}
            />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}
