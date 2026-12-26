import { useState, useMemo, useId } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import type { Account, Category, GlobalFilters, Tag, Transaction, TransactionPage, TransactionsParams } from '../api/types'
import { IS_DEMO } from '../demo/config'
import { updateTransaction } from '../api/client'
import { firstLedgerPage, queryKeys, refreshLedgerSummaries, useTransactions } from '../api/queries'
import { errorMessage } from '../api/errors'
import { useT, categoryLabel, formatDate, DEFAULT_TAG_COLOR, tagTextColor } from '../i18n'
import CategorySelect from './CategorySelect'
import TagEditor from './TagEditor'
import RuleFormModal from './RuleFormModal'
import TransactionDetailModal from './TransactionDetailModal'
import CardHeader from './CardHeader'
import { transferLink } from './FinanceNav'
import CategoryBadge from './CategoryBadge'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { IconReceipt, IconCheck, IconClose, IconSettings, IconPencil, IconArrowLeft, IconArrowRight, IconChevronRight } from './icons'
import Money from './Money'
import QueryFailure from './QueryFailure'
import SortableTh from './SortableTh'
import { parseAmount } from '../utils/parseNumber'
import { useToast } from '../contexts/ToastContext'

interface Props {
  globalFilters: GlobalFilters
  accounts?: Account[]
  categories: Category[]
  allTags: Tag[]
  pageSize?: number
  description?: string
  amountMin?: number
  amountMax?: number
  merchant?: string
  hideInternalFilters?: boolean
  headerAction?: ReactNode
}

interface EditData {
  description: string
  category: string
  sign: '-' | '+'
  absAmount: string
  tags: string[]
  merchant: string
}

export default function TransactionsTable({ globalFilters, accounts, categories, allTags, pageSize, description, amountMin, amountMax, merchant, hideInternalFilters, headerAction }: Props) {
  const { t, lang, locale, formatCurrency, formatNumber } = useT()
  const showToast = useToast()
  const queryClient = useQueryClient()
  const first = firstLedgerPage(globalFilters)
  const limit = pageSize ?? first.limit
  const [categoryId, setCategoryId] = useState<number | undefined>(undefined)
  const [sortCol,   setSortCol]   = useState<string>('date')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc')

  const [editingId,  setEditingId]  = useState<number | null>(null)
  const [editData,   setEditData]   = useState<EditData | null>(null)
  const [saving,     setSaving]     = useState(false)
  const [saveError,  setSaveError]  = useState<string | null>(null)

  const [createRuleFor, setCreateRuleFor] = useState<Transaction | null>(null)
  const [detailTx,      setDetailTx]      = useState<Transaction | null>(null)
  const compact = useMediaQuery('(max-width: 1199px)')
  const categoryFilterId = useId()

  // ── Dynamic ES labels for non-base categories
  const dynamicEs = useMemo(
    () => Object.fromEntries(categories.filter(c => c.name_es).map(c => [c.name, c.name_es!])),
    [categories],
  )

  // ── Sorted categories for filter dropdown
  const sortedCategories = useMemo(() =>
    [...categories].sort((a, b) =>
      categoryLabel(a.name, lang, dynamicEs).localeCompare(categoryLabel(b.name, lang, dynamicEs)),
    ),
    [categories, lang, dynamicEs],
  )

  // ── Sorted base categories for the inline edit select
  const sortedBaseCategories = useMemo(() =>
    categories
      .filter(c => c.is_base)
      .sort((a, b) => categoryLabel(a.name, lang, dynamicEs).localeCompare(categoryLabel(b.name, lang, dynamicEs))),
    [categories, lang, dynamicEs],
  )

  // ── Non-base categories from DB (for the edit select extra group)
  const dbExtraCategories = useMemo(() =>
    categories
      .filter(c => !c.is_base)
      .map(c => c.name)
      .sort((a, b) => a.localeCompare(b)),
    [categories],
  )

  // ── Tag info map for read-mode chips (color + emoji)
  const tagInfoMap = useMemo(() => {
    const map: Record<string, { color: string; emoji: string | null }> = {}
    for (const tg of allTags) map[tg.name] = { color: tg.color, emoji: tg.emoji }
    return map
  }, [allTags])

  // ── Category color map
  const categoryColorMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const c of categories) if (c.color) map[c.name] = c.color
    return map
  }, [categories])

  const filters: TransactionsParams = {
    ...first,
    category_id: categoryId ?? globalFilters.category_id,
    description: description,
    amount_min:  amountMin,
    amount_max:  amountMax,
    merchant:    merchant ?? globalFilters.merchant,
    limit:       limit,
    sort:        sortCol,
    order:       sortOrder,
  }
  // New filters always start on the first page. Deriving that during render,
  // rather than resetting the page in an effect, avoids first fetching the new
  // filters at the old offset.
  const filtersKey = JSON.stringify(filters)
  const [paging, setPaging] = useState({ filtersKey, page: 0 })
  const page = paging.filtersKey === filtersKey ? paging.page : 0
  function goToPage(next: number) {
    setPaging({ filtersKey, page: next })
  }

  const params: TransactionsParams = { ...filters, offset: page * limit }
  const { data, isPending: loading, isPlaceholderData, error, refetch } = useTransactions(params)

  // Patches the row in place instead of refetching: an edit that moves the row
  // out of the current filter must not make it vanish under the cursor.
  function replaceRow(updated: Transaction) {
    const amountChanged = data?.items.find(item => item.id === updated.id)?.amount !== updated.amount
    queryClient.setQueryData<TransactionPage>(queryKeys.transactions(params), current =>
      current && { ...current, items: current.items.map(item => (item.id === updated.id ? updated : item)) },
    )
    void queryClient.invalidateQueries({ queryKey: queryKeys.transactionsAll, refetchType: amountChanged ? 'active' : 'none' })
    refreshLedgerSummaries(queryClient)
  }

  // ── Edit helpers
  function startEdit(tx: Transaction) {
    setEditingId(tx.id)
    setSaveError(null)
    setEditData({
      description: tx.description,
      category:    tx.category,
      sign:        tx.amount <= 0 ? '-' : '+',
      absAmount:   String(Math.abs(tx.amount)),
      tags:        tx.tags,
      merchant:    tx.merchant ?? '',
    })
  }
  function cancelEdit() {
    setEditingId(null)
    setEditData(null)
    setSaveError(null)
  }
  async function commitEdit(tx: Transaction) {
    if (!editData) return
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
        category:    editData.category,
        amount:      signedAmount,
        tags:        editData.tags,
        merchant:    editData.merchant,
      })
      replaceRow(updated)
      setEditingId(null)
      setEditData(null)
    } catch {
      setSaveError(t.tableSaveError)
    } finally {
      setSaving(false)
    }
  }

  const totalPages = data ? Math.ceil(data.total / limit) : 0
  const start = page * limit + 1
  const end = data ? Math.min(page * limit + limit, data.total) : 0

  function handleSort(col: string) {
    if (col === sortCol) {
      setSortOrder(o => o === 'desc' ? 'asc' : 'desc')
    } else {
      setSortCol(col)
      setSortOrder('desc')
    }
  }

  function sortableHeader(col: string, label: string, className?: string) {
    return (
      <SortableTh
        label={label}
        active={col === sortCol}
        direction={sortOrder}
        onSort={() => handleSort(col)}
        className={className}
      />
    )
  }

  const sorts = [
    { column: 'date', order: 'desc', label: t.newestFirst },
    { column: 'date', order: 'asc', label: t.oldestFirst },
    { column: 'amount', order: 'desc', label: t.highestAmount },
    { column: 'amount', order: 'asc', label: t.lowestAmount },
    ...['account', 'description', 'merchant', 'category'].flatMap((column, i) => {
      const label = [t.tableColAccount, t.tableColDesc, t.colMerchant, t.tableColCategory][i]
      return [{ column, order: 'asc' as const, label: `${label} ↑` }, { column, order: 'desc' as const, label: `${label} ↓` }]
    }),
  ] as const
  const compactMode = compact && editingId === null
  const formatDay = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <>
      <div className={`card ledger-card${compactMode ? ' ledger-card--compact' : ''}`}>
      <CardHeader title={data ? t.ledgerCount(formatNumber(data.total, { decimals: 0 }), data.total === 1) : t.tableTitle} action={
        (compactMode || headerAction) && (
          <div className="ledger-actions">
            {compactMode && (
              <select aria-label={t.sortTransactions} value={`${sortCol}:${sortOrder}`} onChange={event => {
                const sort = sorts.find(s => `${s.column}:${s.order}` === event.target.value)
                if (sort) { setSortCol(sort.column); setSortOrder(sort.order) }
              }}>
                {sorts.map(s => <option key={`${s.column}:${s.order}`} value={`${s.column}:${s.order}`}>{s.label}</option>)}
              </select>
            )}
            {headerAction}
          </div>
        )
      } />

      {!hideInternalFilters && (
        <div className="table-filters">
          <div className="filter-group">
            <label htmlFor={categoryFilterId}>{t.tableFilterCategory}</label>
            <select
              id={categoryFilterId}
              value={categoryId ?? ''}
              onChange={e => setCategoryId(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="">{t.tableFilterAll}</option>
              {sortedCategories.map(c => (
                <option key={c.id} value={c.id}>{categoryLabel(c.name, lang, dynamicEs)}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {error && <QueryFailure message={`${t.tableErrorLoading}${errorMessage(error, t)}`} retry={refetch} />}

      {!error && loading && (
        <div>
          {[0, 1, 2, 3, 4].map(i => (
            <div key={i} className="skeleton" style={{ marginBottom: 10, height: 36 }} />
          ))}
        </div>
      )}

      {!error && !loading && data && data.items.length === 0 && (
        <div className="state-box">
          <IconReceipt size={18} />
          <span>{t.tableNoData}</span>
        </div>
      )}

      {!error && !loading && data && data.items.length > 0 && (
        <>
          {compactMode ? (
            <ul className="ledger-list" aria-busy={isPlaceholderData}>
              {data.items.map((tx, i) => {
                const firstOfDay = sortCol === 'date' && tx.transaction_date !== data.items[i - 1]?.transaction_date
                const account = accounts?.find(a => a.name === tx.account)
                const lastDigits = account?.account_number_masked?.slice(-4)
                return (
                  <li key={tx.id}>
                    {firstOfDay && <h3>{formatDay.format(new Date(`${tx.transaction_date}T12:00:00`))}</h3>}
                    <button type="button" className="ledger-entry" disabled={isPlaceholderData} onClick={() => setDetailTx(tx)}>
                      <span className="ledger-summary">
                        <strong>{tx.merchant || tx.description}</strong>
                        <span>
                          <CategoryBadge label={categoryLabel(tx.category, lang, dynamicEs)} color={categoryColorMap[tx.category]} />
                          {' · '}{tx.account}{lastDigits && ` •${lastDigits}`}
                        </span>
                        {sortCol !== 'date' && <span>{formatDate(tx.transaction_date, lang)}</span>}
                        {tx.is_system && <span>{t.systemTxBadge}</span>}
                        {tx.transfer_status && (
                          <span className={`transfer-status ${tx.transfer_status}`}>{t.transfers.badges[tx.transfer_status]}</span>
                        )}
                      </span>
                      <Money value={tx.amount} currency={tx.currency} signed className={`td-amount ${tx.amount < 0 ? 'neg' : 'pos'}`} />
                      <IconChevronRight size={16} />
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- allow keyboard scrolling of wide ledgers
          <section className="table-wrapper" tabIndex={0} aria-label={t.tableTitle} aria-busy={isPlaceholderData} style={isPlaceholderData ? { opacity: 0.6 } : undefined}>
            <table className="tx-table">
              <thead>
                <tr>
                  {sortableHeader('date', t.tableColDate)}
                  {sortableHeader('account', t.tableColAccount)}
                  {sortableHeader('description', t.tableColDesc)}
                  {sortableHeader('merchant', t.colMerchant, 'th-merchant')}
                  {sortableHeader('category', t.tableColCategory)}
                  <th>{t.tableColTags}</th>
                  {sortableHeader('amount', t.tableColAmount, 'th-amount')}
                  <th><span className="sr-only">{t.tableColActions}</span></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map(tx => {
                  const isEditing = editingId === tx.id
                  const amountColor = isEditing && editData
                    ? (editData.sign === '-' ? 'var(--expense)' : 'var(--income)')
                    : (tx.amount < 0 ? 'var(--expense)' : 'var(--income)')

                  if (isEditing && editData) {
                    return (
                      <tr key={tx.id} className="row-editing">
                        <td className="td-date">{formatDate(tx.transaction_date, lang)}</td>
                        <td className="td-account">{tx.account}</td>
                        <td>
                          <input
                            type="text"
                            className="td-edit-input"
                            aria-label={t.tableColDesc}
                            value={editData.description}
                            disabled={saving}
                            onChange={e => setEditData(d => d ? { ...d, description: e.target.value } : d)}
                            onKeyDown={e => { if (e.key === 'Enter') commitEdit(tx); if (e.key === 'Escape') cancelEdit() }}
                          />
                        </td>
                        <td className="td-merchant">
                          <input
                            type="text"
                            className="td-edit-input"
                            aria-label={t.colMerchant}
                            value={editData.merchant}
                            disabled={saving}
                            placeholder={t.colMerchant}
                            onChange={e => setEditData(d => d ? { ...d, merchant: e.target.value } : d)}
                            onKeyDown={e => { if (e.key === 'Enter') commitEdit(tx); if (e.key === 'Escape') cancelEdit() }}
                          />
                        </td>
                        <td>
                          <CategorySelect
                            ariaLabel={t.tableColCategory}
                            value={editData.category}
                            baseCategories={sortedBaseCategories}
                            extraCategories={dbExtraCategories}
                            lang={lang}
                            t={t}
                            onChange={val => setEditData(d => d ? { ...d, category: val } : d)}
                          />
                        </td>
                        <td className="td-tags">
                          <TagEditor
                            tags={editData.tags}
                            availableTags={allTags}
                            disabled={saving}
                            onChange={tags => setEditData(d => d ? { ...d, tags } : d)}
                            placeholder={t.tagEditorPlaceholder}
                          />
                        </td>
                        <td>
                          <div className="amount-cell" style={{ justifyContent: 'flex-end' }}>
                            <select
                              className="cell-sign"
                              aria-label={t.txDetailSignLabel}
                              value={editData.sign}
                              disabled={saving || tx.transfer_status === 'confirmed'}
                              onChange={e => setEditData(d => d ? { ...d, sign: e.target.value as '-' | '+' } : d)}
                            >
                              <option value="-">{t.previewSignExpense}</option>
                              <option value="+">{t.previewSignIncome}</option>
                            </select>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="td-edit-input"
                              aria-label={t.tableColAmount}
                              style={{ color: amountColor, textAlign: 'right', width: 90 }}
                              value={editData.absAmount}
                              disabled={saving || tx.transfer_status === 'confirmed'}
                              onChange={e => setEditData(d => d ? { ...d, absAmount: e.target.value } : d)}
                              onKeyDown={e => { if (e.key === 'Enter') commitEdit(tx); if (e.key === 'Escape') cancelEdit() }}
                            />
                          </div>
                          {tx.transfer_status === 'confirmed' && (
                            <Link className="transfer-lock" to={transferLink('confirmed', tx.id)}>{t.transfers.unlock}</Link>
                          )}
                          {saveError && (
                            <div className="save-error">{saveError}</div>
                          )}
                        </td>
                        <td>
                          <div className="td-actions">
                            <button
                              className="btn-row-icon btn-row-save"
                              onClick={() => commitEdit(tx)}
                              disabled={saving}
                              title={t.tableSaveRow}
                            ><IconCheck size={15} /></button>
                            <button
                              className="btn-row-icon btn-row-cancel"
                              onClick={cancelEdit}
                              disabled={saving}
                              title={t.tableCancelEdit}
                            ><IconClose size={15} /></button>
                          </div>
                        </td>
                      </tr>
                    )
                  }

                  return (
                    <tr key={tx.id}>
                      <td className="td-date">{formatDate(tx.transaction_date, lang)}</td>
                      <td className="td-account">{tx.account}</td>
                      <td className="td-description" title={tx.description}>
                        <div className="td-desc">{tx.description}</div>
                        {tx.is_system && (
                          <span className="tx-system-badge" title={t.systemTxBadgeTooltip}>
                            {t.systemTxBadge}
                          </span>
                        )}
                        {tx.detail && (
                          <div className="tx-detail-subline">{tx.detail}</div>
                        )}
                        {tx.transfer_status && (
                          <Link className={`transfer-status ${tx.transfer_status}`} to={transferLink(tx.transfer_status, tx.id)}>
                            {t.transfers.badges[tx.transfer_status]}
                          </Link>
                        )}
                      </td>
                      <td className="td-merchant">{tx.merchant ?? ''}</td>
                      <td className="td-category">
                        <CategoryBadge label={categoryLabel(tx.category, lang, dynamicEs)} color={categoryColorMap[tx.category]} />
                      </td>
                      <td className="td-tags">
                        {tx.tags.length > 0 && (
                          <div className="tag-chips-readonly">
                            {tx.tags.map(tag => {
                              const info = tagInfoMap[tag]
                              const color = info?.color ?? DEFAULT_TAG_COLOR
                              const textC = tagTextColor(color)
                              return (
                                <span key={tag} className="tag-chip tag-chip-sm" style={{ background: color, color: textC, borderColor: color + '88' }}>
                                  {info?.emoji ? `${info.emoji} ` : ''}{tag}
                                </span>
                              )
                            })}
                          </div>
                        )}
                      </td>
                      <td className={`td-amount private ${tx.amount < 0 ? 'neg' : 'pos'}`}>
                        {formatCurrency(tx.amount, tx.currency)}
                      </td>
                      <td className="td-row-actions">
                        <div className="td-actions">
                          {!IS_DEMO && <button
                            className="btn-row-icon btn-create-rule"
                            disabled={isPlaceholderData}
                            onClick={() => setCreateRuleFor(tx)}
                            title={t.createRuleBtn}
                            aria-label={t.createRuleBtn}
                          ><IconSettings size={15} /></button>}
                          <button
                            className="btn-row-icon btn-row-edit"
                            disabled={isPlaceholderData}
                            onClick={() => startEdit(tx)}
                            title={t.tableEditRow}
                            aria-label={t.tableEditRow}
                          ><IconPencil size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
          )}

          <div className="pagination">
            <span>{data.total > 0 ? t.tablePaginationInfo(start, end, data.total) : '0'}</span>
            <button onClick={() => goToPage(page - 1)} disabled={page === 0}>
              <IconArrowLeft size={14} /> {t.tablePrev}
            </button>
            <button onClick={() => goToPage(page + 1)} disabled={page >= totalPages - 1}>
              {t.tableNext} <IconArrowRight size={14} />
            </button>
          </div>
        </>
      )}
    </div>

      {!IS_DEMO && createRuleFor && (
        <RuleFormModal
          initialValues={{
            description_mode:  'contains',
            description_value: createRuleFor.description,
            set_category:      createRuleFor.category,
            set_merchant:      createRuleFor.merchant,
            add_tags:          createRuleFor.tags,
          }}
          categories={categories}
          availableTags={allTags}
          onSave={(_, applied) => {
            setCreateRuleFor(null)
            if (applied != null) setDetailTx(null)
            showToast(applied == null ? t.createRuleToast : t.rulesSaveAndApplyToast(applied))
          }}
          onClose={() => setCreateRuleFor(null)}
        />
      )}

      {detailTx && (
        <TransactionDetailModal
          key={detailTx.id}
          tx={detailTx}
          startInDetail
          onCreateRule={IS_DEMO ? undefined : () => setCreateRuleFor(detailTx)}
          sortedBaseCategories={sortedBaseCategories}
          dbExtraCategories={dbExtraCategories}
          allTags={allTags}
          categoryColorMap={categoryColorMap}
          dynamicEs={dynamicEs}
          onClose={() => setDetailTx(null)}
          onSaved={updated => {
            replaceRow(updated)
            setDetailTx(null)
          }}
        />
      )}
    </>
  )
}
