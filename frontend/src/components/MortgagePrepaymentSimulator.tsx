import { useId, useState } from 'react'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import type { MortgageSimulation, MortgageSimulationRequest, PrepaymentMode } from '../api/types'
import { simulateMortgagePrepayment, createMortgagePrepayment } from '../api/client'
import { errorMessage } from '../api/errors'
import Modal from './Modal'
import { IconAlert, IconClose } from './icons'
import DatePicker from './DatePicker'
import { IS_DEMO } from '../demo/config'
import { formatDate, useT } from '../i18n'
import Money, { Percent } from './Money'
import { todayIso } from '../utils/dates'
import NumericInput from './NumericInput'
import { isBlank, isMalformed, parseAmount, parseDecimal, parseOptional, parseOr } from '../utils/parseNumber'

interface Props {
  mortgageId: number
  onClose: () => void
  onApplied: () => void
}

/** Merge both balance curves into a single series keyed by date, for one chart. */
function mergeCurves(sim: MortgageSimulation) {
  const map = new Map<string, { date: string; before?: number; after?: number }>()
  for (const p of sim.balance_before) {
    map.set(p.date, { date: p.date, before: p.balance })
  }
  for (const p of sim.balance_after) {
    const entry = map.get(p.date) ?? { date: p.date }
    entry.after = p.balance
    map.set(p.date, entry)
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
}

export default function MortgagePrepaymentSimulator({ mortgageId, onClose, onApplied }: Props) {
  const { t, lang, formatCurrency, formatCompactCurrency, formatPercent } = useT()
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayIso)
  const [mode, setMode] = useState<PrepaymentMode>('reduce_term')
  const [fee, setFee] = useState('0')
  const [altReturn, setAltReturn] = useState('')
  const [calculation, setCalculation] = useState<{
    request: MortgageSimulationRequest
    result: MortgageSimulation
  } | null>(null)
  const [changed, setChanged] = useState(false)
  const result = calculation?.result
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const titleId = useId()

  const amountValue = parseAmount(amount)
  const feeValue = parseOr(fee, parseAmount, 0)
  const altValue = parseOptional(altReturn, parseDecimal)
  const altInvalid = isMalformed(altReturn, parseDecimal)
  const canRun = amountValue > 0 && date !== '' && Number.isFinite(feeValue) && feeValue >= 0 && !altInvalid

  const amountError = isBlank(amount)
    ? null
    : !Number.isFinite(amountValue)
      ? t.formInvalidNumber
      : amountValue <= 0 ? t.formPositiveNumber : null
  const feeError = isMalformed(fee, parseAmount) || feeValue < 0 ? t.formInvalidNumber : null
  const altError = altInvalid ? t.formInvalidNumber : null

  function edit<T>(set: (value: T) => void, value: T) {
    if (loading || applying) return
    if (calculation) setChanged(true)
    setCalculation(null)
    setError(null)
    set(value)
  }

  async function run() {
    if (!canRun || loading || applying) return
    const request = { amount: amountValue, payment_date: date, mode, fee: feeValue, alt_return_pct: altValue }
    setLoading(true)
    setError(null)
    setCalculation(null)
    try {
      const sim = await simulateMortgagePrepayment(mortgageId, request)
      setCalculation({ request, result: sim })
      setChanged(false)
    } catch (e) {
      setError(errorMessage(e, t))
    }
    setLoading(false)
  }

  async function apply() {
    if (!calculation || applying || loading || !canRun) return
    const { alt_return_pct: _scenarioOnly, ...payment } = calculation.request
    setApplying(true)
    setError(null)
    try {
      await createMortgagePrepayment(mortgageId, payment)
      onApplied()
    } catch (e) {
      setError(errorMessage(e, t))
      setApplying(false)
    }
  }

  const curves = result ? mergeCurves(result) : []

  return (
    <Modal onDismiss={onClose} disabled={applying} labelledBy={titleId} className="modal-wide">
        <div className="modal-header">
          <span className="modal-title" id={titleId}>{t.mortgageSimulatorTitle}</span>
          <button className="modal-close" onClick={onClose} disabled={applying} type="button" aria-label={t.mortgageFormCancel}><IconClose size={15} /></button>
        </div>

        <div className="modal-body">
          <p className="form-hint">{t.mortgageSimulatorIntro}</p>

          <fieldset className="simulation-fields" disabled={loading || applying}>
          <div className="mortgage-form__grid">
            <div className="form-group">
              <label htmlFor="sim-amount" className="amount-label">{t.mortgageSimAmount}</label>
              <NumericInput id="sim-amount" value={amount} onChange={v => edit(setAmount, v)} error={amountError} />
            </div>
            <div className="form-group">
              <label htmlFor="sim-date">{t.mortgageSimDate}</label>
              <DatePicker id="sim-date" value={date} onChange={v => edit(setDate, v)} ariaLabel={t.mortgageSimDate} />
            </div>
            <div className="form-group">
              <label htmlFor="sim-fee">{t.mortgageSimFee} (€)</label>
              <NumericInput id="sim-fee" value={fee} onChange={v => edit(setFee, v)} error={feeError} />
            </div>
            <div className="form-group">
              <label htmlFor="sim-alt">{t.mortgageSimAltReturn} (%)</label>
              <NumericInput id="sim-alt" value={altReturn} onChange={v => edit(setAltReturn, v)} error={altError} placeholder="4" />
              <span className="form-hint">{t.mortgageSimAltReturnInfo}</span>
            </div>
          </div>

          <div className="form-group">
            <span>{t.mortgageSimMode}</span>
            <div className="theme-segmented" role="group" aria-label={t.mortgageSimMode}>
              <button
                type="button"
                className={`theme-seg-btn${mode === 'reduce_term' ? ' active' : ''}`}
                onClick={() => { if (mode !== 'reduce_term') edit(setMode, 'reduce_term') }}
                aria-pressed={mode === 'reduce_term'}
              >{t.mortgageModeReduceTerm}</button>
              <button
                type="button"
                className={`theme-seg-btn${mode === 'reduce_payment' ? ' active' : ''}`}
                onClick={() => { if (mode !== 'reduce_payment') edit(setMode, 'reduce_payment') }}
                aria-pressed={mode === 'reduce_payment'}
              >{t.mortgageModeReducePayment}</button>
            </div>
          </div>

          <button type="button" className="btn-primary" onClick={run} disabled={!canRun || loading || applying}>
            {loading ? t.loading : changed ? t.mortgageSimRecalculate : t.mortgageSimRun}
          </button>
          </fieldset>
          {changed && !loading && <p className="form-hint" role="status">{t.mortgageSimChanged}</p>}

          {error && <div role="alert" className="state-box error"><IconAlert size={26} className="icon" /><span>{error}</span></div>}

          {result && (
            <>
              <div className="mortgage-sim__headline">
                <div className="mortgage-sim__headline-item">
                  <span className="mortgage-sim__key">{t.mortgageSimInterestSaved}</span>
                  <span className="mortgage-sim__value inv-kpi-card__value--pos private">{formatCurrency(result.interest_saved)}</span>
                </div>
                <div className="mortgage-sim__headline-item">
                  <span className="mortgage-sim__key">{t.mortgageSimMonthsSaved}</span>
                  <span className="mortgage-sim__value">{result.months_saved} {t.mortgageMonthsShort}</span>
                </div>
                <div className="mortgage-sim__headline-item">
                  <span className="mortgage-sim__key">{t.mortgageSimImpliedReturn}</span>
                  <span className="mortgage-sim__value">
                    <Percent value={result.implied_annual_return} decimals={2} />
                  </span>
                </div>
              </div>

              <table className="cat-table mortgage-sim__table">
                <thead>
                  <tr>
                    <th className="cat-th-name"><span className="sr-only">{t.tableColConcept}</span></th>
                    <th className="cat-th-num">{t.mortgageSimBefore}</th>
                    <th className="cat-th-num">{t.mortgageSimAfter}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="cat-row">
                    <td className="cat-td-name">{t.mortgageKpiPayment}</td>
                    <td className="cat-td-num private">{formatCurrency(result.before.monthly_payment)}</td>
                    <td className="cat-td-num private">{formatCurrency(result.after.monthly_payment)}</td>
                  </tr>
                  <tr className="cat-row">
                    <td className="cat-td-name">{t.mortgageKpiEndDate}</td>
                    <td className="cat-td-num">{result.before.end_date ? formatDate(result.before.end_date, lang) : '—'}</td>
                    <td className="cat-td-num">{result.after.end_date ? formatDate(result.after.end_date, lang) : '—'}</td>
                  </tr>
                  <tr className="cat-row">
                    <td className="cat-td-name">{t.mortgageKpiTotalInterest}</td>
                    <td className="cat-td-num private">{formatCurrency(result.before.total_interest)}</td>
                    <td className="cat-td-num private">{formatCurrency(result.after.total_interest)}</td>
                  </tr>
                </tbody>
              </table>

              <div className="mortgage-sim__verdict">
                <span>{t.mortgageSimFee}: <Money value={result.fee} /> · {t.mortgageSimNetSaving}: <Money value={result.net_saving} /></span>
                {result.alternative_gain != null && altValue != null && result.after.end_date && (
                  <>
                    <span>{t.mortgageScenario(formatPercent(altValue, { decimals: 2 }), formatDate(date, lang), formatDate(result.after.end_date, lang))}</span>
                    <span>{t.mortgageSimAlternative}: <Money value={result.alternative_gain} /></span>
                    <strong>{t.mortgageDifference}: <Money signed value={result.net_saving - result.alternative_gain} /></strong>
                  </>
                )}
              </div>

              <div className="mortgage-sim__chart">
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={curves}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="date" tickFormatter={v => formatDate(v, lang)} tick={{ fontSize: 12 }} minTickGap={40} />
                    <YAxis tick={{ fontSize: 11 }} width="auto" tickFormatter={v => formatCompactCurrency(Number(v))} />
                    <Tooltip
                      labelFormatter={v => formatDate(String(v), lang)}
                      contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8 }}
                      formatter={value => formatCurrency(Number(value))}
                    />
                    <Legend />
                    <Line type="monotone" dataKey="before" name={t.mortgageSimBefore} stroke="#94a3b8" dot={false} strokeWidth={2} />
                    <Line type="monotone" dataKey="after" name={t.mortgageSimAfter} stroke="var(--primary)" dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={applying}>
            {t.mortgageFormCancel}
          </button>
          {/* Simulating is read-only, but recording the prepayment is a write the
              demo does not accept. */}
          {!IS_DEMO && (
            <button type="button" className="btn-primary" onClick={apply} disabled={!result || applying || loading || !canRun}>
              {t.mortgageSimApply}
            </button>
          )}
        </div>
    </Modal>
  )
}
