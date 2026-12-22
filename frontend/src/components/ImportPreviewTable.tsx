import { useCallback, useMemo, useState } from 'react'
import type { Category, Tag, ImportTransaction, ImportQualityRowFlag } from '../api/types'
import { useT, categoryLabel, formatDate } from '../i18n'
import Money, { Private } from './Money'
import InfoTip from './InfoTip'
import DateInput from './DateInput'
import TagTypeahead from './TagTypeahead'
import PreviewTypeahead, { type PreviewTypeaheadOption } from './PreviewTypeahead'
import type { LiveImportQuality } from './importQuality'
import { IconAlert, IconChevronDown, IconInfo, IconSettings, IconClose, IconLink } from './icons'
import { parseAmount } from '../utils/parseNumber'

export type EditRow = ImportTransaction & {
  _key: number
  isDuplicate?: boolean
  allow_duplicate?: boolean
  _qualityFlags?: ImportQualityRowFlag[]
  _originalCategory?: string
}

interface Props {
  rows: EditRow[]
  categories: Category[]
  allTags: Tag[]
  suggestedColors: Record<string, string>
  onUpdateRow: (key: number, patch: Partial<Omit<EditRow, '_key'>>) => void
  onDeleteRow: (key: number) => void
  onAddBlankRow: () => void
  onCreateRule: (row: EditRow) => void
  showYearWarning?: boolean
  liveQuality: LiveImportQuality
}

export function ImportTotals({ rows, label }: { rows: EditRow[]; label: string }) {
  const { t } = useT()
  const totals = new Map<string, { income: number; expenses: number }>()
  for (const row of rows) {
    const total = totals.get(row.currency) ?? { income: 0, expenses: 0 }
    if (row.amount < 0) total.expenses -= row.amount
    else total.income += row.amount
    totals.set(row.currency, total)
  }
  return (
    <div className="import-totals">
      <strong>{label}</strong>
      {Array.from(totals, ([currency, total]) => (
        <span key={currency}>
          {t.previewTotalExpenses}: <Money className="expense" value={total.expenses} currency={currency} />
          {' · '}{t.previewTotalIncome}: <Money className="income" value={total.income} currency={currency} />
        </span>
      ))}
    </div>
  )
}

// The sign select reads 0 as negative, so committing an empty or zero value
// would silently turn an income row into an expense on the next keystroke.
function AmountCellInput({ amount, color, label, onCommit }: {
  amount: number
  color: string
  label: string
  onCommit: (abs: number) => void
}) {
  const abs = Math.abs(amount)
  const [text, setText] = useState(String(abs))
  const [shown, setShown] = useState(abs)
  if (abs !== shown) {
    setShown(abs)
    setText(String(abs))
  }
  const invalid = !(parseAmount(text) > 0)
  return (
    <input
      type="text"
      inputMode="decimal"
      className="cell-input cell-amount"
      aria-label={label}
      aria-invalid={invalid || undefined}
      value={text}
      style={{ color }}
      onChange={e => {
        const next = e.target.value
        setText(next)
        const v = parseAmount(next)
        if (v > 0) {
          setShown(v)
          onCommit(v)
        }
      }}
      onBlur={() => { if (invalid) setText(String(abs)) }}
    />
  )
}

export default function ImportPreviewTable({
  rows, categories, allTags, suggestedColors,
  onUpdateRow, onDeleteRow, onAddBlankRow, onCreateRule,
  showYearWarning = false, liveQuality,
}: Props) {
  const { t, lang, formatNumber, formatPercent } = useT()
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [focusedRowKey, setFocusedRowKey] = useState<number | null>(null)

  const flaggedRowCount = liveQuality.flaggedRowKeys.size
  const visibleRows = flaggedOnly
    ? rows.filter(r => liveQuality.flaggedRowKeys.has(r._key) || focusedRowKey === r._key)
    : rows

  const signalLabel = (code: string) => t.importQualitySignalLabels[code] ?? t.importQualityUnknownSignal
  const signalMessage = (code: string) => t.importQualitySignalMessages[code] ?? t.importQualityUnknownSignal
  const severityMark = (severity: string) => severity === 'info' ? <IconInfo size={12} /> : <IconAlert size={12} />
  const flagBadges = (row: EditRow, field: string) => {
    const flags = (liveQuality.rowFlagsByKey.get(row._key) ?? []).filter(flag => flag.fields.includes(field))
    if (flags.length === 0) return null
    return (
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 3 }}>
        {flags.map(flag => {
          const title = `${signalLabel(flag.code)} — ${signalMessage(flag.code)}`
          const color = flag.severity === 'error' ? 'var(--expense)' : flag.severity === 'warning' ? 'var(--warning-text)' : 'var(--text-muted)'
          return (
            <InfoTip key={flag.code} text={title}>
              <span className="import-dup-badge" style={{ color, borderColor: color }}>{severityMark(flag.severity)}</span>
            </InfoTip>
          )
        })}
      </div>
    )
  }

  const dynamicEs = useMemo(
    () => Object.fromEntries(categories.filter(c => c.name_es).map(c => [c.name, c.name_es!])),
    [categories],
  )

  const baseCategories = useMemo(() =>
    categories
      .filter(c => c.is_base)
      .sort((a, b) => categoryLabel(a.name, lang, dynamicEs).localeCompare(categoryLabel(b.name, lang, dynamicEs))),
    [categories, lang, dynamicEs],
  )

  const customCategories = useMemo(() => {
    const baseNames = new Set(categories.filter(c => c.is_base).map(c => c.name))
    const seen = new Set<string>()
    const result: string[] = []
    for (const row of rows) {
      const val = row.category.trim()
      if (val && !baseNames.has(val) && !seen.has(val)) { seen.add(val); result.push(val) }
    }
    return result.sort()
  }, [rows, categories])

  const categoryOptions = useMemo<PreviewTypeaheadOption[]>(() => [
    ...baseCategories.map(c => ({ value: c.name, label: categoryLabel(c.name, lang, dynamicEs) })),
    ...customCategories.map(cat => ({ value: cat, label: categoryLabel(cat, lang, dynamicEs) })),
  ], [baseCategories, customCategories, lang, dynamicEs])

  const getPreviewCategoryLabel = useCallback(
    (value: string) => categoryLabel(value, lang, dynamicEs),
    [lang, dynamicEs],
  )

  const normalizeCategoryInput = useCallback((input: string, options: PreviewTypeaheadOption[]) => {
    const trimmed = input.trim()
    const lower = trimmed.toLocaleLowerCase(lang)
    const match = options.find(opt => {
      const optionValue = opt.value.toLocaleLowerCase(lang)
      const optionLabel = (opt.label ?? getPreviewCategoryLabel(opt.value)).toLocaleLowerCase(lang)
      return optionValue === lower || optionLabel === lower
    })
    return match?.value ?? trimmed
  }, [getPreviewCategoryLabel, lang])

  const distinctMerchants = useMemo(() => {
    const seen = new Set<string>()
    for (const row of rows) { const m = row.merchant?.trim(); if (m) seen.add(m) }
    return [...seen].sort()
  }, [rows])

  const distinctPreviewTagNames = useMemo(() => {
    const seen = new Set<string>()
    for (const row of rows) for (const tag of row.tags) if (tag) seen.add(tag)
    return [...seen].sort()
  }, [rows])

  const hasLowConf = rows.some(r =>
    (liveQuality.rowFlagsByKey.get(r._key) ?? []).some(flag => flag.code === 'low_confidence_category')
  )
  const merchantOptions = useMemo(() => distinctMerchants.map(m => ({ value: m })), [distinctMerchants])

  return (
    <div>
      <div style={{ marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn-outline" onClick={onAddBlankRow}>{t.modalAddRow}</button>
        {(flaggedOnly || flaggedRowCount > 0) && (
          <button
            type="button"
            className="btn-outline"
            onClick={() => setFlaggedOnly(v => !v)}
            aria-pressed={flaggedOnly}
          >
            {flaggedOnly ? t.importQualityShowAllRows : t.importQualityFlaggedOnly}
          </button>
        )}
        {hasLowConf && (
          <span className="confidence-hint" style={{ fontSize: 12 }}>
            <IconAlert size={13} /> {t.modalLowConfidence}
          </span>
        )}
      </div>

      {showYearWarning && (
        <div className="year-warning-banner">
          <IconAlert size={15} /> {t.modalYearNotFound}
        </div>
      )}

      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scroll wide editable rows by keyboard */}
      <section className="preview-table-wrap" tabIndex={0} aria-label={t.importReviewStep}>
        <table className="preview-table">
          <thead>
            <tr>
              <th className="preview-compact">{t.importRowDetails}</th>
              <th>{t.previewColDate}</th>
              <th>{t.previewColDesc}</th>
              <th>{t.colMerchant}</th>
              <th>{t.previewColAmount}</th>
              <th>{t.previewColCategory}</th>
              <th>{t.previewColTags}</th>
              <th>{t.previewColConf}</th>
              <th><span className="sr-only">{t.tableColActions}</span></th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 && (
              <tr>
                <td colSpan={9} style={{ color: 'var(--text-muted)', padding: 14, textAlign: 'center' }}>
                  {t.importQualityNoFlaggedRows}
                </td>
              </tr>
            )}
            {visibleRows.map(row => {
              const rowFlags = liveQuality.rowFlagsByKey.get(row._key) ?? []
              const lowConf = rowFlags.some(flag => flag.code === 'low_confidence_category')
              const isDuplicate = liveQuality.duplicateRowKeys.has(row._key) && !row.allow_duplicate
              const amountColor = row.amount < 0 ? 'var(--expense)' : row.amount > 0 ? 'var(--income)' : 'inherit'
              const rowClass = [lowConf ? 'row-low-confidence' : '', isDuplicate ? 'row-duplicate' : ''].filter(Boolean).join(' ')
              return (
                <tr
                  key={row._key}
                  className={rowClass || undefined}
                  data-expanded={expanded === row._key}
                  onFocus={() => setFocusedRowKey(row._key)}
                  onBlur={e => {
                    const nextFocus = e.relatedTarget
                    if (!(nextFocus instanceof Node) || !e.currentTarget.contains(nextFocus)) {
                      setFocusedRowKey(current => current === row._key ? null : current)
                    }
                  }}
                >
                  <td className="preview-compact">
                    <button type="button" className="preview-disclosure" aria-expanded={expanded === row._key}
                      onClick={() => setExpanded(expanded === row._key ? null : row._key)}>
                      <span>
                        {row.description || t.importRowDetails}
                        <small>{formatDate(row.transaction_date, lang)} · {getPreviewCategoryLabel(row.category)}</small>
                        {isDuplicate && <small>{t.importDuplicateBadge}</small>}
                        {rowFlags.map(flag => <small key={flag.code}>{signalLabel(flag.code)}</small>)}
                      </span>
                      <Private>{formatNumber(row.amount, { decimals: 2 })} {row.currency}</Private>
                      <IconChevronDown size={17} />
                    </button>
                  </td>
                  <td data-label={t.previewColDate}>
                    <DateInput
                      className="cell-input cell-date"
                      ariaLabel={t.previewColDate}
                      value={row.transaction_date}
                      lang={lang}
                      onChange={iso => onUpdateRow(row._key, { transaction_date: iso })}
                    />
                    {flagBadges(row, 'transaction_date')}
                  </td>
                  <td data-label={t.previewColDesc}>
                    <input
                      type="text"
                      className="cell-input cell-desc"
                      aria-label={t.previewColDesc}
                      value={row.description}
                      onChange={e => onUpdateRow(row._key, { description: e.target.value })}
                    />
                    {isDuplicate && (
                      <div className="import-dup-badge-wrap" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="import-dup-badge">{t.importDuplicateBadge}</span>
                        <button
                          type="button"
                          onClick={() => onUpdateRow(row._key, { allow_duplicate: true, isDuplicate: false })}
                          title={t.importDuplicateOverrideTooltip}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--primary)',
                            cursor: 'pointer',
                            fontSize: 12,
                            padding: 0,
                            textDecoration: 'underline',
                          }}
                        >
                          {t.importDuplicateOverrideLabel}
                        </button>
                      </div>
                    )}
                    {row.detail && (
                      <div className="tx-detail-subline tx-detail-subline--input-aligned">{row.detail}</div>
                    )}
                    {flagBadges(row, 'description')}
                  </td>
                  <td data-label={t.colMerchant}>
                    <PreviewTypeahead
                      value={row.merchant ?? ''}
                      options={merchantOptions}
                      placeholder={t.importMerchantPlaceholder}
                      className="cell-merchant import-merchant-input"
                      ariaLabel={t.colMerchant}
                      onChange={value => onUpdateRow(row._key, { merchant: value || null })}
                    />
                    {flagBadges(row, 'merchant')}
                  </td>
                  <td data-label={`${t.previewColAmount} (${row.currency})`}>
                    <div className="amount-cell">
                      <select
                        className="cell-sign"
                        aria-label={t.txDetailSignLabel}
                        value={row.amount <= 0 ? '-' : '+'}
                        onChange={e => {
                          const neg = e.target.value === '-'
                          onUpdateRow(row._key, { amount: neg ? -Math.abs(row.amount) : Math.abs(row.amount) })
                        }}
                        title={row.amount <= 0 ? t.previewSignExpense : t.previewSignIncome}
                      >
                        <option value="-">{t.previewSignExpense}</option>
                        <option value="+">{t.previewSignIncome}</option>
                      </select>
                      <AmountCellInput
                        amount={row.amount}
                        color={amountColor}
                        label={t.previewColAmount}
                        onCommit={abs => onUpdateRow(row._key, { amount: row.amount <= 0 ? -abs : abs })}
                      />
                    </div>
                    {flagBadges(row, 'amount')}
                  </td>
                  <td data-label={t.previewColCategory}>
                    <div className="category-cell-wrap">
                      <PreviewTypeahead
                        value={row.category}
                        options={categoryOptions}
                        onChange={val => onUpdateRow(row._key, { category: val })}
                        placeholder={t.previewCategoryCustomPlaceholder || t.previewCategoryCustom}
                        className="cell-category"
                        ariaLabel={t.previewColCategory}
                        getLabel={getPreviewCategoryLabel}
                        normalizeInput={normalizeCategoryInput}
                      />
                      {flagBadges(row, 'category')}
                      {row.matched_rule_id != null && (
                        <span
                          className="rule-match-badge"
                          title={t.ruleMatchTooltip(row.matched_rule_name ?? '')}
                        >
                          <IconLink size={11} /> {t.ruleMatchBadge}
                        </span>
                      )}
                    </div>
                  </td>
                  <td data-label={t.previewColTags}>
                    <TagTypeahead
                      tags={row.tags}
                      availableTags={allTags}
                      suggestedColors={suggestedColors}
                      previewTagNames={distinctPreviewTagNames}
                      onChange={tags => onUpdateRow(row._key, { tags })}
                      placeholder={t.tagTypeaheadPlaceholder}
                      ariaLabel={t.previewColTags}
                    />
                  </td>
                  <td data-label={t.previewColConf}>
                    {row.category_confidence !== null ? (
                      <span className={`conf-badge ${lowConf ? 'conf-low' : 'conf-ok'}`}>
                        {formatPercent(row.category_confidence, { unit: 'fraction', decimals: 0 })}
                      </span>
                    ) : (
                      <span className="conf-badge conf-na">—</span>
                    )}
                  </td>
                  <td>
                    <div className="td-actions">
                      <button
                        className="btn-row-icon btn-create-rule"
                        onClick={() => onCreateRule(row)}
                        title={t.createRuleBtn}
                      ><IconSettings size={15} /></button>
                      <button
                        className="btn-row-delete"
                        onClick={() => onDeleteRow(row._key)}
                        title={t.previewDeleteRow}
                      ><IconClose size={15} /></button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
      <ImportTotals rows={visibleRows} label={t.importVisible(visibleRows.length, rows.length)} />
    </div>
  )
}
