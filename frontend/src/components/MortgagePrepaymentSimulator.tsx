import { useId, useState } from 'react'
import type { MortgageSimulation, MortgageSimulationRequest, PrepaymentMode } from '../api/types'
import { simulateMortgagePrepayment, createMortgagePrepayment } from '../api/client'
import { errorMessage } from '../api/errors'
import Modal from './Modal'
import { IconAlert, IconClose } from './icons'
import InfoTip from './InfoTip'
import { MortgageSimulationChart } from './MortgageCharts'
import DatePicker from './DatePicker'
import { IS_DEMO } from '../demo/config'
import { formatDate, useT } from '../i18n'
import Money, { Percent } from './Money'
import { formatMonth } from '../utils'
import { todayIso } from '../utils/dates'
import NumericInput from './NumericInput'
import { isBlank, isMalformed, parseAmount, parseDecimal, parseOptional, parseOr } from '../utils/parseNumber'

interface Props {
  mortgageId: number
  onClose: () => void
  onApplied: () => void
}

interface Calculation {
  request: MortgageSimulationRequest
  result: MortgageSimulation
}

function revealSummary(node: HTMLDivElement | null) {
  node?.scrollIntoView?.({ block: 'nearest' })
}

function SavingsComparison({ request, result }: Calculation) {
  const { t, locale, formatPercent } = useT()
  const rate = request.alt_return_pct
  const gain = result.alternative_gain
  const fee = <span>{t.mortgageSimFee}: <Money value={result.fee} /></span>
  if (rate == null || gain == null || result.worth_it == null || !result.after.end_date) {
    return (
      <div className="mortgage-sim__net">
        {fee} · {t.mortgageSimNetSaving}: <Money value={result.net_saving} />
        <p>{rate == null ? t.mortgageSimEnterRate : t.mortgageSimNoHorizon}</p>
      </div>
    )
  }

  const difference = Math.abs(result.net_saving - gain)
  const verdict = difference === 0 ? t.mortgageSimTie
    : result.worth_it ? t.mortgageSimPrepayAhead : t.mortgageSimInvestAhead
  const from = formatMonth(request.payment_date.slice(0, 7), locale)
  const until = formatMonth(result.after.end_date.slice(0, 7), locale)
  return (
    <div className="mortgage-sim__comparison">
      <strong>{t.mortgageSimCompare(formatPercent(rate, { decimals: 3, minDecimals: 0 }))}</strong>
      <dl>
        <div><dt>{t.mortgageSimNetSaving}</dt><dd><Money value={result.net_saving} /></dd></div>
        <div><dt>{t.mortgageSimAlternative}</dt><dd><Money value={gain} /></dd></div>
        <div><dt>{t.mortgageSimDifference}</dt><dd><Money value={difference} /></dd></div>
      </dl>
      <p>{fee} · {t.mortgageScenario(from, until)}</p>
      <strong className="mortgage-sim__verdict" role="status">{verdict}</strong>
    </div>
  )
}

export default function MortgagePrepaymentSimulator({ mortgageId, onClose, onApplied }: Props) {
  const { t, lang, formatCurrency } = useT()
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayIso)
  const [mode, setMode] = useState<PrepaymentMode>('reduce_term')
  const [fee, setFee] = useState('0')
  const [altReturn, setAltReturn] = useState('')
  const [calculation, setCalculation] = useState<Calculation | null>(null)
  const [changed, setChanged] = useState(false)
  const result = calculation?.result
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const titleId = useId()

  const amountValue = parseAmount(amount)
  const feeValue = parseOr(fee, parseAmount, 0)
  const altValue = parseOptional(altReturn, parseDecimal)
  const altError = isMalformed(altReturn, parseDecimal) ? t.formInvalidNumber
    : altValue != null && altValue < -100 ? t.mortgageSimReturnTooLow : null
  const canRun = amountValue > 0 && date !== '' && Number.isFinite(feeValue) && feeValue >= 0 && !altError

  const amountError = isBlank(amount)
    ? null
    : !Number.isFinite(amountValue)
      ? t.formInvalidNumber
      : amountValue <= 0 ? t.formPositiveNumber : null
  const feeError = isMalformed(fee, parseAmount) || feeValue < 0 ? t.formInvalidNumber : null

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

  const modes = [
    { value: 'reduce_term', label: t.mortgageModeReduceTerm, help: t.mortgageModeReduceTermInfo },
    { value: 'reduce_payment', label: t.mortgageModeReducePayment, help: t.mortgageModeReducePaymentInfo },
  ] as const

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
              <NumericInput id="sim-alt" value={altReturn} onChange={v => edit(setAltReturn, v)} error={altError} />
              <span className="form-hint">{t.mortgageSimAltReturnInfo}</span>
            </div>
          </div>

          <div className="form-group mortgage-sim__modes">
            <span>{t.mortgageSimMode}</span>
            <div className="theme-segmented" role="group" aria-label={t.mortgageSimMode}>
              {modes.map(({ value, label, help }) => (
                <div key={value} className="mortgage-sim__mode">
                  <button
                    type="button"
                    className={`theme-seg-btn${mode === value ? ' active' : ''}`}
                    onClick={() => { if (mode !== value) edit(setMode, value) }}
                    aria-pressed={mode === value}
                  >{label}</button>
                  <InfoTip hover label={t.mortgageSimModeHelp(label)} text={help}>
                    <span aria-hidden="true">?</span>
                  </InfoTip>
                </div>
              ))}
            </div>
          </div>

          <button type="button" className="btn-primary" onClick={run} disabled={!canRun || loading || applying}>
            {loading ? t.loading : changed ? t.mortgageSimRecalculate : t.mortgageSimRun}
          </button>
          </fieldset>
          {changed && !loading && <p className="form-hint" role="status">{t.mortgageSimChanged}</p>}

          {error && <div role="alert" className="state-box error"><IconAlert size={26} className="icon" /><span>{error}</span></div>}

          {calculation && result && (
            <div ref={revealSummary}>
              <div className="mortgage-sim__headline" role="status">
                <div className="mortgage-sim__headline-item">
                  <span className="mortgage-sim__key">{t.mortgageSimInterestSaved}</span>
                  <Money className="mortgage-sim__value inv-kpi-card__value--pos" value={result.interest_saved} />
                </div>
                <div className="mortgage-sim__headline-item">
                  {result.mode === 'reduce_payment' ? (
                    <>
                      <span className="mortgage-sim__key">
                        {t.mortgageSimNewPayment}
                        {result.after.next_payment_date && <span>· {formatDate(result.after.next_payment_date, lang)}</span>}
                      </span>
                      <span className="mortgage-sim__value">
                        <Money value={result.after.monthly_payment} /> <small>(<Money signed value={result.payment_delta} />)</small>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="mortgage-sim__key">{t.mortgageSimMonthsSaved}</span>
                      <span className="mortgage-sim__value">{result.months_saved} {t.mortgageMonthsShort}</span>
                    </>
                  )}
                </div>
                <div className="mortgage-sim__headline-item">
                  <span className="mortgage-sim__key">
                    {t.mortgageSimImpliedReturn} <InfoTip text={t.mortgageSimImpliedReturnInfo} />
                  </span>
                  <Percent className="mortgage-sim__value" value={result.implied_annual_return} decimals={2} />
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
                    <td className="cat-td-name">
                      {result.before.next_payment_date
                        ? t.mortgageSimPaymentOn(formatDate(result.before.next_payment_date, lang))
                        : t.mortgageColPayment}
                    </td>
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

              <MortgageSimulationChart result={result} />
              <SavingsComparison {...calculation} />
            </div>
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
