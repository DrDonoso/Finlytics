import { useId, useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { deleteBudgetLimit, putBudgetLimit } from '../api/client'
import { errorMessage } from '../api/errors'
import { useBudgetSuggestions } from '../api/queries'
import type { BudgetLimit, BudgetOverview } from '../api/types'
import { useToast } from '../contexts/ToastContext'
import { IS_DEMO } from '../demo/config'
import { useT } from '../i18n'
import { formatMonth } from '../utils'
import { parseAmount } from '../utils/parseNumber'
import ConfirmDialog from './ConfirmDialog'
import Modal from './Modal'
import Money from './Money'
import NumericInput from './NumericInput'
import QueryFailure from './QueryFailure'
import { IconClose, IconLightbulb, IconTrash } from './icons'

interface Props {
  data: BudgetOverview
  categories: { id: number; label: string }[]
  initialId?: number
  onSaved: () => void
  onClose: () => void
}

export default function BudgetEditor({ data, categories, initialId, onSaved, onClose }: Props) {
  const { t, locale, formatNumber } = useT()
  const b = t.budgets
  const toast = useToast()
  const title = useId()
  const form = useId()
  const period = formatMonth(data.month, locale)
  const suggestions = useBudgetSuggestions(data.month)
  const [category, setCategory] = useState(initialId)
  const [draft, setDraft] = useState<{ amount: string; currency: string } | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [removing, setRemoving] = useState(false)
  const group = data.groups.find(g => g.categories.some(row => row.category_id === category))
  const saved = group?.categories.find(row => row.category_id === category)
  const selected = categories.find(c => c.id === category)
  const proposals = suggestions.data?.filter(item => item.category_id === category) ?? []
  const fields = draft ?? {
    amount: saved ? formatNumber(saved.limit, { decimals: 2 }) : '',
    currency: group?.currency ?? (proposals.length === 1 ? proposals[0].currency : 'EUR'),
  }
  const amount = parseAmount(fields.amount)
  const validAmount = amount > 0 && amount < 1e12 && Math.round(amount * 100) / 100 === amount
  const validCurrency = /^[A-Z]{3}$/.test(fields.currency)
  const write = useMutation({
    mutationFn: ({ id, limit }: { id: number; limit: BudgetLimit | null }) => limit
      ? putBudgetLimit(data.month, id, limit) : deleteBudgetLimit(data.month, id),
    onSuccess: (_, { limit }) => {
      onSaved()
      toast(limit ? b.saved : b.removed)
    },
  })
  const pending = write.isPending
  const error = write.error && errorMessage(write.error, t)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    if (IS_DEMO || pending || !selected || !validAmount || !validCurrency) return
    write.mutate({ id: selected.id, limit: { amount, currency: fields.currency } })
  }

  return (
    <Modal labelledBy={title} onDismiss={onClose} disabled={pending} className="budget-dialog">
      <div className="modal-header">
        <h2 className="modal-title" id={title}>{IS_DEMO ? b.suggestions : b.edit} · {period}</h2>
        <button type="button" className="modal-close" disabled={pending} onClick={onClose} aria-label={t.modalClose}><IconClose /></button>
      </div>
      <form id={form} className="modal-body" onSubmit={submit}>
        {!IS_DEMO && <p>{b.scope}</p>}
        <div className="form-group">
          <label htmlFor="budget-category">{t.filterCategory}</label>
          <select className="form-input" id="budget-category" value={category ?? ''} disabled={pending} required
            onChange={event => {
              setCategory(Number(event.target.value))
              setDraft(null)
              setSubmitted(false)
              write.reset()
            }}>
            <option value="" disabled>{b.choose}</option>
            {[...categories].sort((a, z) => a.label.localeCompare(z.label, locale)).map(c => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </div>
        {selected && !IS_DEMO && (
          <div className="budget-fields">
            <div className="form-group">
              <label htmlFor="budget-amount">{b.limit}</label>
              <div className="private">
                <NumericInput id="budget-amount" value={fields.amount} onChange={value => setDraft({ ...fields, amount: value })}
                  disabled={pending} error={validAmount ? null : t.bills.invalidAmount} showError={submitted} />
              </div>
            </div>
            <div className="form-group">
              <label htmlFor="budget-currency">{t.accountsCreateLabelCurrency}</label>
              <input className="form-input" id="budget-currency" value={fields.currency} maxLength={3} disabled={pending}
                onChange={event => setDraft({ ...fields, currency: event.target.value.toUpperCase() })} />
              {submitted && !validCurrency && <span className="form-field-error" role="alert">{b.invalidCurrency}</span>}
            </div>
          </div>
        )}
        {selected && (suggestions.error ? (
          <QueryFailure message={errorMessage(suggestions.error, t)} retry={suggestions.refetch} />
        ) : suggestions.isPending ? <p role="status">{t.loading}</p> : !proposals.length ? <p>{b.noSuggestion}</p> : (
          <section className="budget-proposals">
            <h3><IconLightbulb /> {b.suggestions}</h3>
            <p>{b.explanation}</p>
            {proposals.map(item => (
              <div key={item.currency}>
                <dl>
                  {item.history.map(point => (
                    <div key={point.month}>
                      <dt>{formatMonth(point.month, locale)}</dt><dd><Money value={point.spent} currency={item.currency} /></dd>
                    </div>
                  ))}
                  <div><dt>{b.average} · {item.currency}</dt><dd><Money value={item.amount} currency={item.currency} /></dd></div>
                </dl>
                {item.skipped_months > 0 && <p>{b.skipped(item.skipped_months)}</p>}
                {!IS_DEMO && <button type="button" className="card-link" disabled={pending}
                  onClick={() => setDraft({ amount: formatNumber(item.amount, { decimals: 2 }), currency: item.currency })}>
                  {b.useSuggestion} · {item.currency}
                </button>}
              </div>
            ))}
          </section>
        ))}
        {error && !removing && <p role="alert" className="import-error">{error}</p>}
      </form>
      {!IS_DEMO && (
        <div className="modal-footer">
          {saved && <button type="button" className="card-link budget-remove" disabled={pending}
            onClick={() => { write.reset(); setRemoving(true) }}><IconTrash /> {b.remove}</button>}
          <button type="button" className="btn-secondary" disabled={pending} onClick={onClose}>{t.modalBtnCancel}</button>
          <button type="submit" form={form} className="btn-primary" disabled={pending || !selected}>{pending ? t.loading : t.tableSaveRow}</button>
        </div>
      )}
      {removing && selected && (
        <ConfirmDialog title={b.remove} action={b.remove} destructive pending={pending} error={error}
          onCancel={() => { write.reset(); setRemoving(false) }} onConfirm={() => write.mutate({ id: selected.id, limit: null })}>
          <p>{b.removePrompt(selected.label, period)}</p>
        </ConfirmDialog>
      )}
    </Modal>
  )
}
