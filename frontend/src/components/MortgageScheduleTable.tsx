import { useState } from 'react'
import type { MortgageScheduleYear } from '../api/types'
import { IconAlert, IconCheck, IconChevronDown, IconLoading } from './icons'
import { Private } from './Money'
import { usePrivacy } from '../contexts/PrivacyContext'
import { useT, formatDate } from '../i18n'

interface Props {
  years: MortgageScheduleYear[]
  /** Whether an account/category is linked: without one a past row can only
   *  be reported as elapsed, never as confirmed paid. */
  linked: boolean
  /** Oldest charge on record. Years ending before it are outside what the
   *  ledger covers, so no payment count is claimed for them. */
  chargesFrom?: string | null
  loading: boolean
  error: string | null
}

/** Amortization table, collapsed to one row per year and expandable to months. */
export default function MortgageScheduleTable({ years, linked, chargesFrom, loading, error }: Props) {
  const { t, lang, formatCurrency, formatPercent } = useT()
  const { hidden: hideAmounts } = usePrivacy()
  const [expanded, setExpanded] = useState(() => new Set([new Date().getFullYear()]))

  const coverageYear = chargesFrom ? Number(chargesFrom.slice(0, 4)) : null

  function toggle(year: number) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(year)) next.delete(year)
      else next.add(year)
      return next
    })
  }

  if (loading) {
    return <div className="state-box"><IconLoading size={26} /><span>{t.loading}</span></div>
  }
  if (error) {
    return <div className="state-box error"><IconAlert size={26} className="icon" /><span>{error}</span></div>
  }
  if (years.length === 0) {
    return <div className="state-box"><span>{t.noDataPeriod}</span></div>
  }

  const totals = years.reduce(
    (acc, y) => ({
      payment: acc.payment + y.payment,
      interest: acc.interest + y.interest,
      principal: acc.principal + y.principal,
      prepayment: acc.prepayment + y.prepayment,
    }),
    { payment: 0, interest: 0, principal: 0, prepayment: 0 },
  )

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scroll the schedule by keyboard
    <section className="cat-table-wrap mortgage-schedule" aria-label={t.mortgageScheduleTitle} tabIndex={0}>
      <table className="cat-table">
        <thead>
          <tr>
            <th className="cat-th-name">{t.mortgageColYear}</th>
            <th className="cat-th-num">{t.mortgageColPayment}</th>
            <th className="cat-th-num">{t.mortgageColInterest}</th>
            <th className="cat-th-num">{t.mortgageColPrincipal}</th>
            <th className="cat-th-num">{t.mortgageColPrepayment}</th>
            <th className="cat-th-num">{t.mortgageColBalance}</th>
          </tr>
        </thead>
        <tbody>
          {years.map(year => {
            const open = expanded.has(year.year)
            return [
              <tr key={year.year} className="cat-row mortgage-schedule__year">
                <td className="cat-td-name">
                  <button
                    type="button"
                    className="mortgage-schedule__toggle"
                    aria-expanded={open}
                    onClick={() => toggle(year.year)}
                  >
                    <IconChevronDown size={14} className={`sidebar-arrow${open ? ' open' : ''}`} /> {year.year}
                    {year.months_elapsed > 0 && (!linked || coverageYear == null || year.year >= coverageYear) && (
                      <span className="mortgage-schedule__year-progress">
                        {linked
                          ? t.mortgageSchedulePaidCount(year.months_paid, year.months_total)
                          : t.mortgageScheduleElapsedCount(year.months_elapsed, year.months_total)}
                      </span>
                    )}
                  </button>
                </td>
                <td className="cat-td-num private">{formatCurrency(year.payment)}</td>
                <td className="cat-td-num private">{formatCurrency(year.interest)}</td>
                <td className="cat-td-num private">{formatCurrency(year.principal)}</td>
                <td className="cat-td-num">{year.prepayment > 0 ? <Private>{formatCurrency(year.prepayment)}</Private> : '—'}</td>
                <td className="cat-td-num private">{formatCurrency(year.closing_balance)}</td>
              </tr>,
              ...(open ? year.months.map(row => (
                <tr
                  key={`${year.year}-${row.period_index}`}
                  className={`cat-row mortgage-schedule__month${linked ? ` is-${row.status}` : ''}`}
                >
                  <td className="cat-td-name">
                    <span className="mortgage-schedule__marker">
                      {row.status === 'paid' && (
                        <IconCheck
                          size={13}
                          className="mortgage-schedule__paid"
                          title={row.charged != null && !hideAmounts
                            ? t.mortgageSchedulePaidOn(formatCurrency(row.charged))
                            : t.mortgageSchedulePaid}
                        />
                      )}
                    </span>
                    {formatDate(row.date, lang)}
                    {row.projected && <span className="mortgage-schedule__projected" title={t.mortgageProjectionNote}>~</span>}
                    <span className="mortgage-schedule__rate">{formatPercent(row.annual_rate, { decimals: 3 })}</span>
                  </td>
                  <td className="cat-td-num private">{formatCurrency(row.payment)}</td>
                  <td className="cat-td-num private">{formatCurrency(row.interest)}</td>
                  <td className="cat-td-num private">{formatCurrency(row.principal)}</td>
                  <td className="cat-td-num">{row.prepayment > 0 ? <Private>{formatCurrency(row.prepayment)}</Private> : '—'}</td>
                  <td className="cat-td-num private">{formatCurrency(row.closing_balance)}</td>
                </tr>
              )) : []),
            ]
          })}
        </tbody>
        <tfoot>
          <tr className="mortgage-schedule__total">
            <td className="cat-td-name">{t.mortgageScheduleTotal}</td>
            <td className="cat-td-num private">{formatCurrency(totals.payment)}</td>
            <td className="cat-td-num private">{formatCurrency(totals.interest)}</td>
            <td className="cat-td-num private">{formatCurrency(totals.principal)}</td>
            <td className="cat-td-num private">{formatCurrency(totals.prepayment)}</td>
            <td className="cat-td-num">—</td>
          </tr>
        </tfoot>
      </table>
    </section>
  )
}
