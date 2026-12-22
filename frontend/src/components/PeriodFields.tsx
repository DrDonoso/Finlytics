import { useId, useState } from 'react'
import { useToday } from '../hooks/useToday'
import { useT, formatDate } from '../i18n'
import { RANGE_PRESETS, formatMonth, matchPreset, monthRange, presetRange, type DateRange, type RangePreset } from '../utils'
import DatePicker from './DatePicker'

let lastPickedPreset: RangePreset | undefined

export function PeriodLabel({ from, to }: DateRange) {
  const { lang, locale, t } = useT()
  if (!from && !to) return t.filterPresetAll
  if (from && from === to) return formatDate(from, lang)
  const month = from.slice(0, 7)
  if (from.endsWith('-01') && monthRange(month).to === to) return formatMonth(month, locale)
  return `${from ? formatDate(from, lang) : '…'} – ${to ? formatDate(to, lang) : '…'}`
}

export default function PeriodFields({ range, onChange }: { range: DateRange; onChange: (range: DateRange) => void }) {
  const uid = useId()
  const { t } = useT()
  const today = useToday()
  const [picked, setPicked] = useState(lastPickedPreset)
  const active = matchPreset(range, today, picked)
  const labels: Record<RangePreset, string> = {
    thisMonth: t.filterPresetThisMonth, lastMonth: t.filterPresetLastMonth,
    '3m': t.filterPreset3m, '6m': t.filterPreset6m, '12m': t.filterPreset12m,
    ytd: t.filterPresetYtd, all: t.filterPresetAll,
  }
  return (
    <>
      <div className="filter-group filter-group-period">
        <label htmlFor={`${uid}-period`}>{t.filterPresetsLabel}</label>
        <select id={`${uid}-period`} value={active ?? 'custom'} onChange={event => {
          const preset = RANGE_PRESETS.find(p => p === event.target.value)
          if (!preset) return
          lastPickedPreset = preset
          setPicked(preset)
          onChange(presetRange(preset, today))
        }}>
          {RANGE_PRESETS.map(p => <option key={p} value={p}>{labels[p]}</option>)}
          {!active && <option value="custom" disabled>{t.filterPresetCustom}</option>}
        </select>
      </div>
      <div className="date-range-wrap">
        <div className="filter-group">
          <label htmlFor={`${uid}-from`}>{t.filterFrom}</label>
          <DatePicker id={`${uid}-from`} value={range.from} onChange={from => onChange({ from, to: range.to })} ariaLabel={t.filterFrom} />
        </div>
        <span className="date-range-sep" aria-hidden="true">—</span>
        <div className="filter-group">
          <label htmlFor={`${uid}-to`}>{t.filterTo}</label>
          <DatePicker id={`${uid}-to`} value={range.to} onChange={to => onChange({ from: range.from, to })} ariaLabel={t.filterTo} />
        </div>
      </div>
    </>
  )
}
