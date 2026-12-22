import type { Account, Category, Tag, GlobalFilters } from '../api/types'
import { useT, categoryLabel, DEFAULT_TAG_COLOR, tagTextColor, formatDate } from '../i18n'
import { useId, useMemo, useState } from 'react'
import TagFilterSelect from './TagFilterSelect'
import PeriodFields, { PeriodLabel } from './PeriodFields'
import type { DateRange } from '../utils'
import { IconClose, IconTag, IconArrowUp, IconArrowDown, IconFilter, IconChevronDown } from './icons'

interface Props {
  filters: GlobalFilters
  /** The page's own default period, which "clear" returns to and the active count ignores. */
  defaults: DateRange
  accounts: Account[]
  categories: Category[]
  tags: Tag[]
  onChange: (f: GlobalFilters) => void
  onClear?: () => void
}

export default function GlobalFilterBar({ filters, defaults, accounts, categories, tags, onChange, onClear }: Props) {
  const { t, lang } = useT()
  const [open, setOpen] = useState(false)
  const [tagsOpen, setTagsOpen] = useState(false)
  const uid = useId()
  const ids = {
    body:    `${uid}-body`,
    account: `${uid}-account`,
    tags:    `${uid}-tags`,
  }

  const dynamicEs = useMemo(
    () => Object.fromEntries(categories.filter(c => c.name_es).map(c => [c.name, c.name_es!])),
    [categories],
  )

  function set(patch: Partial<GlobalFilters>) {
    onChange({ ...filters, ...patch })
  }

  const accountName = accounts.find(a => a.id === filters.account_id)?.name

  const categoryName = categories.find(c => c.id === filters.category_id)?.name
  const category = categoryName ? categoryLabel(categoryName, lang, dynamicEs) : `${t.filterCategory} · ${filters.category_id}`

  const dateChanged = filters.from !== defaults.from || filters.to !== defaults.to
  const activeCount = filters.tags.length
    + (filters.account_id !== undefined ? 1 : 0)
    + (filters.category_id !== undefined ? 1 : 0)
    + (filters.flow !== undefined ? 1 : 0)
    + (filters.merchant !== undefined ? 1 : 0)
    + (filters.day !== undefined ? 1 : 0)
  const hasClearable = activeCount > 0 || dateChanged

  return (
    <div className="filter-bar" data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className="filter-bar-toggle"
        aria-expanded={open}
        aria-controls={ids.body}
        onClick={() => setOpen(o => !o)}
      >
        <IconFilter size={16} />
        <span className="filter-bar-toggle__label">{t.btnFilters}</span>
        <span className="filter-bar-toggle__summary"><PeriodLabel from={filters.from} to={filters.to} /></span>
        {!filters.account_id && <span className="filter-bar-toggle__account">{t.filterAllAccounts}</span>}
        {activeCount > 0 && (
          <span className="filter-bar-toggle__count">{t.filtersActiveCount(activeCount)}</span>
        )}
        <IconChevronDown size={16} className="filter-bar-toggle__chevron" />
      </button>

      <div className="filter-bar-body" id={ids.body}>
        <PeriodFields range={filters} onChange={range => set({ ...range, day: undefined })} />

        <div className="filter-group">
          <label htmlFor={ids.account}>{t.filterAccount}</label>
          <select
            id={ids.account}
            value={filters.account_id ?? ''}
            onChange={e =>
              set({ account_id: e.target.value ? Number(e.target.value) : undefined })
            }
          >
            <option value="">{t.filterAllAccounts}</option>
            {accounts.map(a => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>

        {tags.length > 0 && <>
          <button type="button" className="btn-secondary filter-tag-toggle" aria-expanded={tagsOpen}
            aria-controls={`${uid}-choices`} onClick={() => setTagsOpen(!tagsOpen)}>
            <IconTag size={15} /><span id={ids.tags}>{t.filterTag}</span>
            {filters.tags.length > 0 && ` (${filters.tags.length})`}<IconChevronDown size={15} />
          </button>
          <div className="filter-group filter-group-tags" id={`${uid}-choices`} hidden={!tagsOpen}>
            {tagsOpen && (
              <TagFilterSelect
                availableTags={tags}
                selected={filters.tags}
                onChange={next => set({ tags: next })}
                labelledBy={ids.tags}
              />
            )}
          </div>
        </>}
      </div>

      {hasClearable && (
        <div className="filter-chips">
          {filters.account_id !== undefined && (
            <span className="filter-chip">
              {accountName ?? `${t.filterAccount} · ${filters.account_id}`}
              <button type="button" className="filter-chip-remove" onClick={() => set({ account_id: undefined })}
                aria-label={t.tagChipRemoveNamed(accountName ?? t.filterAccount)}><IconClose size={13} /></button>
            </span>
          )}
          {filters.flow !== undefined && (
            <span className="filter-chip filter-chip-flow">
              {filters.flow === 'expense'
                ? <><IconArrowDown size={13} />{t.filterExpenseOnly}</>
                : <><IconArrowUp size={13} />{t.filterIncomeOnly}</>}
              <button
                type="button"
                className="filter-chip-remove"
                onClick={() => set({ flow: undefined })}
                aria-label={t.tagChipRemoveNamed(filters.flow === 'expense' ? t.filterExpenseOnly : t.filterIncomeOnly)}
              ><IconClose size={13} /></button>
            </span>
          )}
          {filters.category_id !== undefined && (
            <span className="filter-chip">
              {category}
              <button
                type="button"
                className="filter-chip-remove"
                onClick={() => set({ category_id: undefined })}
                aria-label={t.tagChipRemoveNamed(category)}
              ><IconClose size={13} /></button>
            </span>
          )}
          {filters.merchant !== undefined && (
            <span className="filter-chip">
              {t.filterChipMerchant}: {filters.merchant}
              <button
                type="button"
                className="filter-chip-remove"
                onClick={() => set({ merchant: undefined })}
                aria-label={t.tagChipRemoveNamed(`${t.filterChipMerchant}: ${filters.merchant}`)}
              ><IconClose size={13} /></button>
            </span>
          )}
          {filters.day !== undefined && (
            <span className="filter-chip">
              {t.filterChipDay}: {formatDate(filters.day, lang)}
              <button
                type="button"
                className="filter-chip-remove"
                onClick={() => set({ day: undefined })}
                aria-label={t.tagChipRemoveNamed(`${t.filterChipDay}: ${formatDate(filters.day, lang)}`)}
              ><IconClose size={13} /></button>
            </span>
          )}
          {filters.tags.map(tagName => {
            const tag = tags.find(tg => tg.name === tagName)
            const color = tag?.color || DEFAULT_TAG_COLOR
            const textC = tagTextColor(color)
            return (
              <span
                key={tagName}
                className="filter-chip filter-chip-tag"
                style={{ background: color, color: textC, borderColor: color }}
              >
                {tag?.emoji ? `${tag.emoji} ` : <IconTag size={13} />}{tagName}
                <button
                  type="button"
                  className="filter-chip-remove"
                  onClick={() => set({ tags: filters.tags.filter(n => n !== tagName) })}
                  aria-label={t.tagChipRemoveNamed(tagName)}
                  style={{ color: textC }}
                ><IconClose size={13} /></button>
              </span>
            )
          })}
          {onClear && (
            <button type="button" className="btn-clear-filters" onClick={onClear}>
              {t.filterClear}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
