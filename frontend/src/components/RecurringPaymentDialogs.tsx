import { useId, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { Account, RecurringPayment, RecurringStatus, RecurringSuggestion, RecurringTerms } from '../api/types'
import { IS_DEMO } from '../demo/config'
import { formatDate, useT } from '../i18n'
import { isBlank, parseAmount, parseDecimal } from '../utils/parseNumber'
import ConfirmDialog from './ConfirmDialog'
import DatePicker from './DatePicker'
import { financeLink } from './FinanceNav'
import { IconClose } from './icons'
import Modal from './Modal'
import Money from './Money'
import NumericInput from './NumericInput'
import PriceChange from './PriceChange'

type Payment = RecurringPayment | RecurringSuggestion
const INTERVALS = [1, 2, 3, 6, 12] as const

export function PaymentEvidence({ payment }: { payment: Payment }) {
  const { t, lang } = useT()
  if (!payment.history.length) return <p className="bill-muted">{t.bills.noHistory}</p>
  return (
    <ul className="bill-history">
      {payment.history.map(row => (
        <li key={row.transaction_id}>
          <Link to={financeLink('/transactions', {
            from: row.charged_on, to: row.charged_on, account_id: payment.account_id, tags: [],
          })}>{formatDate(row.charged_on, lang)}</Link>
          <span>{row.description}</span>
          <Money value={row.amount} currency={payment.currency} />
        </li>
      ))}
    </ul>
  )
}

interface DialogProps {
  pending: boolean
  error: string | null
  onClose: () => void
}

interface HistoryProps extends DialogProps {
  payment: RecurringPayment
  account: string
  onEdit: () => void
  onStatus: (status: RecurringStatus) => void
}

export function PaymentHistory({ payment, account, pending, error, onClose, onEdit, onStatus }: HistoryProps) {
  const { t, formatNumber } = useT()
  const b = t.bills
  const [ending, setEnding] = useState(false)
  const title = useId()
  const active = payment.status === 'active'
  return (
    <Modal labelledBy={title} onDismiss={onClose} disabled={pending} className="bill-dialog">
      <div className="modal-header">
        <h2 className="modal-title" id={title}>{payment.name}</h2>
        <button type="button" className="modal-close" onClick={onClose} disabled={pending} aria-label={t.modalClose}><IconClose /></button>
      </div>
      <div className="modal-body">
        <p className="bill-muted">
          {b.intervals[payment.interval_months]} · {account}
          {!active && ` · ${payment.status === 'paused' ? b.paused : b.ended}`}
        </p>
        {active && payment.reminder_days !== null && (
          <p className="bill-muted">{b.reminderSet(formatNumber(payment.reminder_days, { decimals: 0 }))}</p>
        )}
        {payment.increase && <PriceChange change={payment.increase} currency={payment.currency} />}
        {payment.variable && <p className="bill-muted">{b.variableHint}</p>}
        <h3>{b.history}</h3>
        <PaymentEvidence payment={payment} />
        {error && !ending && <p role="alert" className="import-error">{error}</p>}
      </div>
      {!IS_DEMO && payment.status !== 'ended' && (
        <div className="modal-footer">
          <button type="button" className="card-link bill-end" disabled={pending} onClick={() => setEnding(true)}>{b.end}</button>
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => onStatus(active ? 'paused' : 'active')}>
            {active ? b.pause : b.resume}
          </button>
          <button type="button" className="btn-primary" disabled={pending} onClick={onEdit}>{b.edit}</button>
        </div>
      )}
      {ending && (
        <ConfirmDialog
          title={b.endTitle(payment.name)} action={b.end} destructive pending={pending} error={error}
          onCancel={() => setEnding(false)} onConfirm={() => onStatus('ended')}
        >
          <p>{b.endHint}</p>
        </ConfirmDialog>
      )}
    </Modal>
  )
}

interface FormProps extends DialogProps {
  initial?: Payment
  accounts: Account[]
  today: string
  onSave: (terms: RecurringTerms) => void
}

export function PaymentForm({ initial, accounts, today, pending, error, onClose, onSave }: FormProps) {
  const { t, formatNumber } = useT()
  const b = t.bills
  const title = useId()
  const form = useId()
  const suggestion = initial && 'suggestion_key' in initial
  const [name, setName] = useState(initial?.name ?? '')
  const [match, setMatch] = useState(initial?.match_text ?? '')
  const [accountId, setAccountId] = useState(initial?.account_id ?? accounts[0]?.id)
  const [currency, setCurrency] = useState(initial?.currency ?? accounts[0]?.currency ?? '')
  const [period, setPeriod] = useState(String(initial?.interval_months ?? 1))
  const [anchor, setAnchor] = useState(initial?.anchor_date ?? today)
  const [amountText, setAmount] = useState(() => {
    if (!initial) return ''
    const price = 'current_amount' in initial && !initial.variable ? initial.current_amount : initial.amount
    return formatNumber(price, { decimals: 2 })
  })
  const [variable, setVariable] = useState(initial?.variable ?? false)
  const [leadText, setLead] = useState(String(initial?.reminder_days ?? ''))
  const [submitted, setSubmitted] = useState(false)

  const amount = parseAmount(amountText)
  const amountError = amount > 0 && amount < 1e12 && Math.round(amount * 100) / 100 === amount ? null : b.invalidAmount
  const days = isBlank(leadText) ? null : parseDecimal(leadText)
  const daysError = days !== null && (!Number.isInteger(days) || days < 0 || days > 365) ? b.invalidDays : null
  const interval = INTERVALS.find(value => String(value) === period)
  const valid = name.trim() && accountId && /^[A-Z]{3}$/.test(currency) && anchor

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    if (pending || !valid || !interval || amountError || daysError) return
    onSave({
      name: name.trim(), match_text: match.trim() || name.trim(), account_id: accountId,
      currency, interval_months: interval, anchor_date: anchor, amount, variable, reminder_days: days,
    })
  }

  return (
    <Modal labelledBy={title} onDismiss={onClose} disabled={pending} className="bill-dialog">
      <div className="modal-header">
        <h2 className="modal-title" id={title}>{suggestion ? b.review : initial ? b.edit : b.add}</h2>
        <button type="button" className="modal-close" onClick={onClose} disabled={pending} aria-label={t.modalClose}><IconClose /></button>
      </div>
      <form id={form} className="modal-body" onSubmit={submit}>
        {suggestion && (
          <div className="bill-evidence">
            <h3>{b.evidence}</h3>
            <PaymentEvidence payment={initial} />
          </div>
        )}
        <fieldset className="bill-fields" disabled={pending}>
          <div className="form-group">
            <label htmlFor="bill-name">{t.accountsCreateLabelName}</label>
            <input className="form-input" id="bill-name" required maxLength={160} value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="bill-account">{t.filterAccount}</label>
            <select id="bill-account" className="form-input" value={accountId} onChange={e => {
              const account = accounts.find(item => String(item.id) === e.target.value)
              if (account) { setAccountId(account.id); setCurrency(account.currency) }
            }}>
              {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </div>
          <div className="form-group bill-wide">
            <label htmlFor="bill-match">{b.match}</label>
            <input id="bill-match" className="form-input" maxLength={200} value={match} placeholder={name} onChange={e => setMatch(e.target.value)} />
            <span className="form-hint">{b.matchHint}</span>
          </div>
          <div className="form-group">
            <label htmlFor="bill-frequency">{b.frequency}</label>
            <select id="bill-frequency" className="form-input" value={period} onChange={e => setPeriod(e.target.value)}>
              {INTERVALS.map(value => <option key={value} value={value}>{b.intervals[value]}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label htmlFor="bill-anchor">{b.billingDate}</label>
            <DatePicker id="bill-anchor" ariaLabel={b.billingDate} value={anchor} onChange={setAnchor} disabled={pending} />
            <span className="form-hint">{b.billingHint}</span>
          </div>
          <div className="form-group">
            <label htmlFor="bill-amount">{t.tableColAmount}</label>
            <div className="private">
              <NumericInput id="bill-amount" value={amountText} onChange={setAmount} error={amountError} showError={submitted} />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="bill-currency">{t.accountsCreateLabelCurrency}</label>
            <input id="bill-currency" className="form-input" maxLength={3} required value={currency} onChange={e => setCurrency(e.target.value.toUpperCase())} />
          </div>
          <div className="bill-wide">
            <input id="bill-variable" type="checkbox" checked={variable} onChange={e => setVariable(e.target.checked)} />
            <label htmlFor="bill-variable"> {b.variable}</label>
            {variable && <p className="form-hint">{b.variableHint}</p>}
          </div>
          <div className="form-group bill-wide">
            <label htmlFor="bill-reminder">{b.reminder}</label>
            <NumericInput id="bill-reminder" inputMode="numeric" value={leadText} onChange={setLead} placeholder={b.off} error={daysError} showError={submitted} />
            <span className="form-hint">{b.reminderHint}</span>
          </div>
        </fieldset>
        {submitted && !valid && <p role="alert" className="import-error">{b.invalidTerms}</p>}
        {error && <p role="alert" className="import-error">{error}</p>}
      </form>
      <div className="modal-footer">
        <button type="button" className="btn-secondary" disabled={pending} onClick={onClose}>{t.modalBtnCancel}</button>
        <button type="submit" form={form} className="btn-primary" disabled={pending}>
          {pending ? t.loading : suggestion ? b.confirm : t.tableSaveRow}
        </button>
      </div>
    </Modal>
  )
}
