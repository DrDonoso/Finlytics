import { useState } from 'react'
import { useT } from '../i18n'
import CardHeader from './CardHeader'
import Money, { Percent } from './Money'
import QueryFailure from './QueryFailure'
import { IconLoading } from './icons'
import { useIsCompactNav } from '../hooks/useMediaQuery'

interface Entry {
  id: number | string
  name: string
  amount: number
  selected: boolean
  toggle: () => void
}

interface Props {
  title: string
  rows: Entry[]
  loading: boolean
  error: string | null
  retry: () => void
  merchants?: boolean
  cashflow?: boolean
  periodExpense?: number
  currency?: string
}

export default function SpendingRanking({ title, rows, loading, error, retry, merchants, cashflow, periodExpense, currency }: Props) {
  const { t, formatPercent } = useT()
  const [expanded, setExpanded] = useState(false)
  const total = rows.reduce((sum, row) => sum + row.amount, 0)
  const compact = useIsCompactNav()
  const limit = merchants ? 8 : compact ? 4 : 6
  const selected = rows.slice(limit).find(row => row.selected)
  const visible = expanded ? rows : selected ? [...rows.slice(0, limit - 1), selected] : rows.slice(0, limit)
  const coverage = periodExpense && total <= periodExpense + .005 && (merchants || total < periodExpense - .005)
    ? t.merchantCoverage(formatPercent(total / periodExpense, { unit: 'fraction', decimals: 0 })) : null
  return (
    <div className={`card spending-ranking${merchants ? ' merchants-card' : ' cat-card'}`}>
      <CardHeader title={title} action={rows.length > limit && (
        <button type="button" className="card-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? t.showLess : t.showAllItems(rows.length)}
        </button>
      )} />
      {error ? <QueryFailure message={error} retry={retry} /> : loading ? (
        <div className="state-box"><IconLoading size={18} />{t.loading}</div>
      ) : rows.length === 0 ? <p>{merchants ? t.topMerchantsEmpty : cashflow ? t.transfers.noOutflows : t.heatmapEmpty}</p> : (
        <>
          <div className="rank-head">
            <span>{merchants ? t.colMerchant : t.tableColCategory}</span>
            <span>{merchants ? t.merchantShare(rows.length) : cashflow ? t.transfers.outflowShare : t.expenseShare}</span>
            <span>{t.tableColAmount}</span>
          </div>
          <ol>
            {visible.map(row => {
              const denominator = merchants ? total : periodExpense
              const share = denominator && denominator > 0 ? row.amount / denominator : null
              return (
                <li key={row.id}>
                  <button className="rank-row" type="button" aria-pressed={row.selected} onClick={row.toggle}>
                    <strong>{row.name}</strong>
                    <Percent value={share} unit="fraction" />
                    <Money value={row.amount} currency={currency} />
                    {!merchants && share != null && <span aria-hidden="true" className="rank-track"><span style={{ width: `${Math.min(100, share * 100)}%` }} /></span>}
                  </button>
                </li>
              )
            })}
          </ol>
          <div className="rank-total">
            <span>{title} · {rows.length}</span>
            <Money value={total} currency={currency} />
          </div>
          {(coverage || merchants || expanded || rows.some(row => row.selected)) && (
            <p className="coverage-note">{coverage && `${coverage}. `}{merchants ? t.merchantContext : t.categoryCoverage}</p>
          )}
        </>
      )}
    </div>
  )
}
