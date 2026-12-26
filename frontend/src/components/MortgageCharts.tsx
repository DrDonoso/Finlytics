import { AreaChart, Area, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import type { MortgageBalancePoint, MortgageScheduleYear, MortgageSimulation } from '../api/types'
import { formatDate, useT } from '../i18n'
import { formatMonth } from '../utils'
import Money from './Money'

const AXIS_TICK = { fontSize: 11 }
const TOOLTIP_STYLE = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 8,
}

export function MortgageSimulationChart({ result }: { result: MortgageSimulation }) {
  const { t, locale, formatCurrency, formatCompactCurrency } = useT()
  const series = [
    { key: 'before', points: result.balance_before, name: t.mortgageSimDebtBefore, colour: 'var(--text-muted)' },
    { key: 'after', points: result.balance_after, name: t.mortgageSimDebtAfter, colour: 'var(--primary)' },
    { key: 'invested', points: result.balance_invested, name: t.mortgageSimInvested, colour: 'var(--income)' },
  ] as const

  // The investment starts on the selected day; the mortgage uses its contractual due day.
  const months = new Map<string, { month: string; before?: number; after?: number; invested?: number }>()
  for (const { key, points } of series) {
    for (const point of points) {
      const month = point.date.slice(0, 7)
      const entry = months.get(month) ?? { month }
      entry[key] = point.balance
      months.set(month, entry)
    }
  }
  const data = [...months.values()].sort((a, b) => a.month.localeCompare(b.month))
  const finalInvestment = result.balance_invested[result.balance_invested.length - 1]

  return (
    <div className="mortgage-sim__chart">
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis dataKey="month" tick={AXIS_TICK} tickFormatter={v => formatMonth(v, locale, true)} minTickGap={32} />
          <YAxis tick={AXIS_TICK} width="auto" tickFormatter={v => formatCompactCurrency(Number(v))} />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={v => formatMonth(String(v), locale)}
            formatter={value => formatCurrency(Number(value))}
          />
          <Legend iconSize={18} />
          {series.map(({ key, points, name, colour }) => points.length > 0 && (
            <Line
              key={key} type="monotone" dataKey={key} name={name}
              stroke={colour} strokeWidth={2} strokeDasharray={key === 'invested' ? '6 4' : undefined}
              legendType="plainline" dot={false} connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      {finalInvestment && (
        <p>{t.mortgageSimFinalValue}: <Money value={finalInvestment.balance} /></p>
      )}
    </div>
  )
}

/**
 * Outstanding-balance curve.
 *
 * Real instalments and projected ones are drawn as two separate areas so the
 * estimated tail is visually distinct from settled history.
 */
export function MortgageBalanceChart({ points }: { points: MortgageBalancePoint[] }) {
  const { t, lang, formatCurrency, formatCompactCurrency } = useT()
  if (points.length === 0) {
    return <div className="state-box"><span>{t.noDataPeriod}</span></div>
  }

  // Duplicate the boundary point in both series so the two areas join seamlessly.
  const firstProjected = points.findIndex(p => p.projected)
  const data = points.map((p, i) => ({
    date: p.date,
    real: !p.projected || (firstProjected > 0 && i === firstProjected) ? p.balance : null,
    projected: p.projected ? p.balance : null,
  }))

  return (
    <ResponsiveContainer width="100%" height={260}>
      <AreaChart data={data}>
        <defs>
          <linearGradient id="mortgageBalanceFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
        <XAxis dataKey="date" tick={AXIS_TICK} tickFormatter={v => formatDate(v, lang)} minTickGap={32} />
        <YAxis tick={AXIS_TICK} width="auto" tickFormatter={v => formatCompactCurrency(Number(v))} />
        <Tooltip contentStyle={TOOLTIP_STYLE} labelFormatter={v => formatDate(String(v), lang)} formatter={value => formatCurrency(Number(value))} />
        <Area
          type="monotone"
          dataKey="real"
          name={t.mortgageSeriesBalance}
          stroke="var(--primary)"
          strokeWidth={2}
          fill="url(#mortgageBalanceFill)"
          connectNulls
        />
        <Area
          type="monotone"
          dataKey="projected"
          name={t.mortgageSeriesProjected}
          stroke="var(--primary)"
          strokeWidth={2}
          strokeDasharray="5 4"
          fill="url(#mortgageBalanceFill)"
          fillOpacity={0.4}
          connectNulls
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}

/** Stacked principal-vs-interest split per year — shows how the mix flips over time. */
export function MortgageCompositionChart({ years }: { years: MortgageScheduleYear[] }) {
  const { t, formatCurrency, formatCompactCurrency } = useT()
  if (years.length === 0) {
    return <div className="state-box"><span>{t.noDataPeriod}</span></div>
  }

  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={years}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
        <XAxis dataKey="year" tick={AXIS_TICK} minTickGap={16} />
        <YAxis tick={AXIS_TICK} width="auto" tickFormatter={v => formatCompactCurrency(Number(v))} />
        <Tooltip contentStyle={TOOLTIP_STYLE} formatter={value => formatCurrency(Number(value))} />
        <Legend />
        <Bar dataKey="interest" name={t.mortgageSeriesInterest} stackId="a" fill="#f59e0b" />
        <Bar dataKey="principal" name={t.mortgageSeriesPrincipal} stackId="a" fill="var(--primary)" />
      </BarChart>
    </ResponsiveContainer>
  )
}
