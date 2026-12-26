import { useState, useId } from 'react'
import { Link } from 'react-router'
import type { Category, Tag, Transaction } from '../api/types'
import { updateTransaction } from '../api/client'
import Modal from './Modal'
import { useT, categoryLabel, formatDate } from '../i18n'
import { parseAmount } from '../utils/parseNumber'
import CategoryBadge from './CategoryBadge'
import { transferLink } from './FinanceNav'
import CategorySelect from './CategorySelect'
import TagEditor from './TagEditor'
import { IconClose } from './icons'
import Money from './Money'

interface EditData {
  description: string
  category: string
  sign: '-' | '+'
  absAmount: string
  tags: string[]
  merchant: string
}

interface Props {
  tx: Transaction
  sortedBaseCategories: Category[]
  dbExtraCategories: string[]
  allTags: Tag[]
  categoryColorMap: Record<string, string>
  dynamicEs: Record<string, string>
  onClose: () => void
  onSaved: (updated: Transaction) => void
  startInDetail?: boolean
  onCreateRule?: () => void
}

export default function TransactionDetailModal({
  tx,
  sortedBaseCategories,
  dbExtraCategories,
  allTags,
  categoryColorMap,
  dynamicEs,
  onClose,
  onSaved,
  startInDetail = false,
  onCreateRule,
}: Props) {
  const { t, lang } = useT()
  const fieldId = useId()
  const [editing, setEditing] = useState(!startInDetail)

  const [editData, setEditData] = useState<EditData>({
    description: tx.description,
    category: tx.category,
    sign: tx.amount <= 0 ? '-' : '+',
    absAmount: String(Math.abs(tx.amount)),
    tags: tx.tags,
    merchant: tx.merchant ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const linked = tx.transfer_status === 'confirmed'

  async function handleSave() {
    const parsed = parseAmount(editData.absAmount)
    if (!Number.isFinite(parsed)) {
      setSaveError(t.formInvalidNumber)
      return
    }
    const abs = Math.abs(parsed)
    const signedAmount = editData.sign === '-' ? -abs : abs
    setSaving(true)
    setSaveError(null)
    try {
      const updated = await updateTransaction(tx.id, {
        description: editData.description,
        category: editData.category,
        amount: signedAmount,
        tags: editData.tags,
        merchant: editData.merchant,
      })
      onSaved(updated)
    } catch {
      setSaveError(t.tableSaveError)
    } finally {
      setSaving(false)
    }
  }

  const amountColor = editData.sign === '-' ? 'var(--expense)' : 'var(--income)'
  const catColor = categoryColorMap[editData.category]

  if (!editing) {
    return (
      <Modal onDismiss={onClose} labelledBy={`${fieldId}-title`} className="modal-tx-detail">
        <div className="modal-header">
          <h2 id={`${fieldId}-title`} className="modal-title">{t.txDetailModalTitle}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t.modalClose}><IconClose size={16} /></button>
        </div>
        <div className="modal-body ledger-detail">
          <Money value={tx.amount} currency={tx.currency} signed className={`td-amount ${tx.amount < 0 ? 'neg' : 'pos'}`} />
          <strong>{tx.merchant}</strong>
          <p>{tx.description}</p>
          {tx.detail && <p>{tx.detail}</p>}
          <p>{formatDate(tx.transaction_date, lang)} · {tx.account}</p>
          {tx.transfer_status && (
            <div>
              <p>{t.transfers.effects[tx.transfer_status]}</p>
              <Link className="card-link" to={transferLink(tx.transfer_status, tx.id)} onClick={onClose}>
                {t.transfers.badges[tx.transfer_status]} · {t.transfers.review}
              </Link>
            </div>
          )}
          <CategoryBadge label={categoryLabel(tx.category, lang, dynamicEs)} color={catColor} />
          {tx.tags.length > 0 && <p>{tx.tags.join(' · ')}</p>}
        </div>
        <div className="modal-footer">
          {onCreateRule && <button type="button" className="btn-secondary" onClick={onCreateRule}>{t.createRuleBtn}</button>}
          <button type="button" className="btn-primary" onClick={() => setEditing(true)}>{t.tableEditRow}</button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal onDismiss={onClose} disabled={saving} labelledBy={`${fieldId}-title`} className="modal-tx-detail">
        <div className="modal-header">
          <h2 className="modal-title" id={`${fieldId}-title`}>{t.txDetailModalTitle}</h2>
          <button
            className="modal-close"
            onClick={onClose}
            disabled={saving}
            aria-label={t.modalClose}
          ><IconClose size={16} /></button>
        </div>

        <div className="modal-body tx-detail-body">
          {/* ── Read-only fields ─────────────────────────────────── */}
          <div className="tx-detail-field">
            <span className="tx-detail-label">{t.tableColDate}</span>
            <span className="tx-detail-value">{formatDate(tx.transaction_date, lang)}</span>
          </div>
          <div className="tx-detail-field">
            <span className="tx-detail-label">{t.tableColAccount}</span>
            <span className="tx-detail-value">{tx.account}</span>
          </div>

          {/* ── Editable: description ────────────────────────────── */}
          <div className="tx-detail-field tx-detail-field--editable">
            <label className="tx-detail-label" htmlFor={`${fieldId}-desc`}>{t.tableColDesc}</label>
            <input
              id={`${fieldId}-desc`}
              type="text"
              className="td-edit-input"
              value={editData.description}
              disabled={saving}
              onChange={e => setEditData(d => ({ ...d, description: e.target.value }))}
            />
            {tx.detail && (
              <div className="tx-detail-subline-note">{tx.detail}</div>
            )}
          </div>

          {/* ── Editable: merchant ───────────────────────────────── */}
          <div className="tx-detail-field tx-detail-field--editable">
            <label className="tx-detail-label" htmlFor={`${fieldId}-merchant`}>{t.colMerchant}</label>
            <input
              id={`${fieldId}-merchant`}
              type="text"
              className="td-edit-input"
              value={editData.merchant}
              disabled={saving}
              placeholder={t.colMerchant}
              onChange={e => setEditData(d => ({ ...d, merchant: e.target.value }))}
            />
          </div>

          {/* ── Editable: category ───────────────────────────────── */}
          <div className="tx-detail-field tx-detail-field--editable">
            <label className="tx-detail-label" htmlFor={`${fieldId}-category`}>{t.tableColCategory}</label>
            <div className="tx-detail-cat-row">
              {catColor && (
                <CategoryBadge label={categoryLabel(editData.category, lang, dynamicEs)} color={catColor} />
              )}
              <CategorySelect
                id={`${fieldId}-category`}
                value={editData.category}
                baseCategories={sortedBaseCategories}
                extraCategories={dbExtraCategories}
                lang={lang}
                t={t}
                onChange={val => setEditData(d => ({ ...d, category: val }))}
              />
            </div>
          </div>

          {/* ── Editable: amount ─────────────────────────────────── */}
          <div className="tx-detail-field tx-detail-field--editable">
            <label className="tx-detail-label" htmlFor={`${fieldId}-amount`}>{t.tableColAmount}</label>
            <div className="amount-cell">
              <select
                className="cell-sign"
                aria-label={t.txDetailSignLabel}
                value={editData.sign}
                disabled={saving || linked}
                onChange={e =>
                  setEditData(d => ({ ...d, sign: e.target.value as '-' | '+' }))
                }
              >
                <option value="-">{t.previewSignExpense}</option>
                <option value="+">{t.previewSignIncome}</option>
              </select>
              <input
                id={`${fieldId}-amount`}
                type="text"
                inputMode="decimal"
                className="td-edit-input"
                style={{ color: amountColor, flex: 1 }}
                value={editData.absAmount}
                disabled={saving || linked}
                onChange={e =>
                  setEditData(d => ({ ...d, absAmount: e.target.value }))
                }
              />
            </div>
          </div>

          {linked && <p className="form-hint">{t.transfers.unlock}</p>}

          {/* ── Editable: tags ───────────────────────────────────── */}
          <div className="tx-detail-field tx-detail-field--editable">
            <span className="tx-detail-label" id={`${fieldId}-tags`}>{t.tableColTags}</span>
            <TagEditor
              tags={editData.tags}
              availableTags={allTags}
              disabled={saving}
              onChange={tags => setEditData(d => ({ ...d, tags }))}
              placeholder={t.tagEditorPlaceholder}
              labelledBy={`${fieldId}-tags`}
            />
          </div>

          {saveError && <div className="save-error" style={{ marginTop: 8 }}>{saveError}</div>}
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose} disabled={saving}>
            {t.tableCancelEdit}
          </button>
          <button className="btn-primary" onClick={handleSave} disabled={saving}>
            {t.tableSaveRow}
          </button>
        </div>
    </Modal>
  )
}
