import { useState, useRef, useMemo, useEffect, useLayoutEffect, useCallback } from 'react'
import { Link } from 'react-router'
import type {
  Account, Category, Tag,
  ImportTransaction, PreviewResponse, ConfirmRequest, ImportResult,
  ImportQualitySignal,
  ImportQualityRowFlag,
} from '../api/types'
import { previewImport, confirmImport, checkDuplicates } from '../api/client'
import { useT, type Dict, paletteColor } from '../i18n'
import ImportPreviewTable, { ImportTotals, type EditRow } from './ImportPreviewTable'
import RuleFormModal from './RuleFormModal'
import Modal from './Modal'
import { transferLink } from './FinanceNav'
import { useToast } from '../contexts/ToastContext'
import { todayIso } from '../utils/dates'
import { isMalformed, parseAmount } from '../utils/parseNumber'
import NumericInput from './NumericInput'
import { computeLiveImportQuality, type LiveImportQuality } from './importQuality'
import {
  IconBan, IconAlert, IconCheck, IconClose, IconChevronRight,
  IconFileText, IconRefresh,
} from './icons'

const SOFT_CAP = 12
const HARD_CAP = 24

type BatchPhase = 'cap-exceeded' | 'extracting' | 'resolve' | 'preview' | 'confirming' | 'summary'
type ExtractStatus = 'pending' | 'running' | 'done' | 'error'
type ConfirmStatus = 'pending' | 'running' | 'done' | 'error'

interface FileItem {
  /** Its position in `initialFiles`, fixed for the modal's lifetime. */
  id: number
  file: File
  extractStatus: ExtractStatus
  preview: PreviewResponse | null
  rows: EditRow[]
  extractError: string | null
  resolvedAccountName: string  // for no-IBAN files: user-typed/selected account
  confirmStatus: ConfirmStatus
  confirmResult: ImportResult | null
  confirmError: string | null
  originalUnavailable?: boolean
  duplicateCheck?: 'pending' | 'failed' | 'done'
  reviewedAccount?: string
}

interface NewIbanEntry {
  iban: string
  masked: string
  name: string
  touched: boolean
  openingBalance: string
}

interface AccountGroup {
  key: string
  displayName: string
  maskedIban: string | null
  fileIndices: number[]
}

interface Props {
  accounts:     Account[]
  categories:   Category[]
  allTags:      Tag[]
  onClose:      () => void
  onSuccess:    (result: ImportResult) => void
  initialFiles: File[]
}

function friendlyError(e: unknown, t: Dict): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (msg.includes('503')) return t.error503
  if (msg.includes('413')) return t.error413
  if (msg.includes('400')) return t.error400
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('network')) {
    return t.errorNetwork
  }
  return t.errorUnexpected(msg)
}

/** The account a file imports into: a matched one, a new IBAN's typed name, or the one picked by hand. */
function resolveAccount(fi: FileItem, newIbanEntries: NewIbanEntry[]): { name: string; number: string | null } {
  const p = fi.preview
  if (!p) return { name: '', number: null }
  if (p.matched_account_id != null && p.matched_account_name) {
    return { name: p.matched_account_name, number: null }
  }
  if (p.detected_account_iban) {
    const entry = newIbanEntries.find(e => e.iban === p.detected_account_iban)
    return { name: entry?.name.trim() ?? '', number: p.detected_account_iban }
  }
  return { name: fi.resolvedAccountName.trim(), number: null }
}

function toImportTxn(row: EditRow): ImportTransaction {
  return {
    transaction_date:    row.transaction_date,
    amount:              row.amount,
    currency:            row.currency,
    description:         row.description,
    raw_line:            row.raw_line,
    category:            row.category,
    category_confidence: row.category_confidence,
    account_ref:         row.account_ref,
    balance_after:       row.balance_after,
    tags:                row.tags,
    merchant:            row.merchant,
    detail:              row.detail,
    allow_duplicate:     row.allow_duplicate ?? false,
  }
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      resolve(result.split(',')[1] ?? '')
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function qualitySignalLabel(t: Dict, code: string): string {
  return t.importQualitySignalLabels[code] ?? t.importQualityUnknownSignal
}

function qualitySeverityLabel(t: Dict, severity: string): string {
  if (severity === 'error') return t.importQualitySeverityError
  if (severity === 'warning') return t.importQualitySeverityWarning
  return t.importQualitySeverityInfo
}

function duplicateRowCount(liveQuality: LiveImportQuality): number {
  return liveQuality.duplicateRowKeys.size
}

function mergedQualitySignals(liveQuality: LiveImportQuality): ImportQualitySignal[] {
  const duplicateCount = duplicateRowCount(liveQuality)
  const sourceSignals = liveQuality.quality.signals
  const hasDuplicateSignal = sourceSignals.some(signal => signal.code === 'intra_batch_duplicate')
  const signals = sourceSignals.map(signal =>
    signal.code === 'intra_batch_duplicate' && duplicateCount > 0
      ? { ...signal, count: duplicateCount }
      : signal
  )
  if (!hasDuplicateSignal && duplicateCount > 0) {
    signals.push({ code: 'intra_batch_duplicate', severity: 'info', count: duplicateCount })
  }
  return signals
}

function applyDuplicateOverrides(liveQuality: LiveImportQuality, rows: EditRow[]): LiveImportQuality {
  const overriddenKeys = new Set(rows.filter(row => row.allow_duplicate).map(row => row._key))
  if (overriddenKeys.size === 0) return liveQuality

  let removedIntraBatch = 0
  const rowFlags = liveQuality.quality.row_flags.filter(flag => {
    const rowKey = rows[flag.row_index]?._key
    const remove = flag.code === 'intra_batch_duplicate' && rowKey != null && overriddenKeys.has(rowKey)
    if (remove) removedIntraBatch += 1
    return !remove
  })

  const rowFlagsByKey = new Map<number, ImportQualityRowFlag[]>()
  for (const flag of rowFlags) {
    const rowKey = rows[flag.row_index]?._key
    if (rowKey == null) continue
    rowFlagsByKey.set(rowKey, [...(rowFlagsByKey.get(rowKey) ?? []), flag])
  }

  const dbDuplicateRowKeys = new Set([...liveQuality.dbDuplicateRowKeys].filter(key => !overriddenKeys.has(key)))
  const duplicateRowKeys = new Set([...liveQuality.duplicateRowKeys].filter(key => !overriddenKeys.has(key)))
  const flaggedRowKeys = new Set(duplicateRowKeys)
  for (const flag of rowFlags) {
    const rowKey = rows[flag.row_index]?._key
    if (rowKey != null) flaggedRowKeys.add(rowKey)
  }

  return {
    ...liveQuality,
    quality: {
      ...liveQuality.quality,
      summary: {
        ...liveQuality.quality.summary,
        warning_count: Math.max(0, liveQuality.quality.summary.warning_count - removedIntraBatch),
        flagged_row_count: new Set(rowFlags.map(flag => flag.row_index)).size,
      },
      signals: liveQuality.quality.signals
        .map(signal => signal.code === 'intra_batch_duplicate'
          ? { ...signal, count: Math.max(0, signal.count - removedIntraBatch) }
          : signal
        )
        .filter(signal => signal.count > 0),
      row_flags: rowFlags,
    },
    rowFlagsByKey,
    dbDuplicateRowKeys,
    duplicateRowKeys,
    flaggedRowKeys,
  }
}

function ImportQualityPanel({ liveQuality, t }: { liveQuality: LiveImportQuality; t: Dict }) {
  const quality = liveQuality.quality

  const duplicateCount = duplicateRowCount(liveQuality)
  const parts = [
    t.importQualityWarnings(quality.summary.warning_count),
    t.importQualityErrors(quality.summary.error_count),
    t.importQualityInfo(quality.summary.info_count),
  ]
  if (duplicateCount > 0) parts.push(t.importQualityDuplicates(duplicateCount))
  const signals = mergedQualitySignals(liveQuality)

  return (
    <div
      style={{
        border: '1px solid var(--border)',
        borderRadius: 8,
        padding: '8px 10px',
        marginBottom: 10,
        background: 'var(--surface)',
        fontSize: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <strong>{t.importQualityTitle}</strong>
        <span style={{ color: 'var(--text-muted)' }}>{parts.join(' · ')}</span>
      </div>
      {signals.length > 0 && (
        <details open style={{ marginTop: 6 }}>
          <summary style={{ cursor: 'pointer', color: 'var(--text-muted)' }}>{t.importQualityDetails}</summary>
          <ul style={{ margin: '6px 0 0 16px', padding: 0, display: 'grid', gap: 3 }}>
            {signals.map(signal => (
              <li key={signal.code} title={t.importQualitySignalMessages[signal.code] ?? t.importQualityUnknownSignal}>
                <span>{qualitySignalLabel(t, signal.code)}</span>
                <span style={{ color: 'var(--text-muted)' }}> · {qualitySeverityLabel(t, signal.severity)} · {signal.count}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}


export function ImportSteps({ current }: { current: number }) {
  const { t } = useT()
  return (
    <ol className="import-steps">
      {[t.importFilesStep, t.importAccountsStep, t.importReviewStep, t.importResultStep].map((step, i) => (
        <li key={step} aria-current={current === i ? 'step' : undefined}>{step}</li>
      ))}
    </ol>
  )
}

export default function ImportModal({ accounts, categories, allTags, onClose, onSuccess, initialFiles }: Props) {
  const { t } = useT()
  const showToast = useToast()
  const nextKey = useRef(0)
  const dupDebounceTimers = useRef<(ReturnType<typeof setTimeout> | null)[]>([])
  const dupSeqCounters    = useRef<number[]>([])
  const runDupCheckRef    = useRef<(fileIdx: number) => void>(() => {})

  const [phase, setPhase] = useState<BatchPhase>(() =>
    initialFiles.length > HARD_CAP ? 'cap-exceeded' : 'extracting'
  )

  const [fileItems, setFileItems] = useState<FileItem[]>(() =>
    initialFiles.map((f, id) => ({
      id,
      file: f,
      extractStatus: 'pending' as ExtractStatus,
      preview: null,
      rows: [],
      extractError: null,
      resolvedAccountName: '',
      confirmStatus: 'pending' as ConfirmStatus,
      confirmResult: null,
      confirmError: null,
    }))
  )

  const [newIbanEntries, setNewIbanEntries] = useState<NewIbanEntry[]>([])
  const [resolveAttempted, setResolveAttempted] = useState(false)
  const [noIbanNewMode, setNoIbanNewMode] = useState<Record<number, boolean>>({})
  const [noIbanOpeningBalance, setNoIbanOpeningBalance] = useState<Record<number, string>>({})
  // With no accounts to pick from, a file without an IBAN always creates a new one.
  const isNoIbanNew = useCallback(
    (idx: number) => accounts.length === 0 || (noIbanNewMode[idx] ?? false),
    [accounts.length, noIbanNewMode],
  )
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const initializedOpenGroupKeys = useRef<Set<string>>(new Set())
  const [createRuleRow, setCreateRuleRow] = useState<EditRow | null>(null)
  const filesByAccount = useMemo(() => {
    const groups = new Map<string, FileItem[]>()
    for (const item of fileItems) {
      const { name } = resolveAccount(item, newIbanEntries)
      if (!name) continue
      const group = groups.get(name)
      if (group) group.push(item)
      else groups.set(name, [item])
    }
    return groups
  }, [fileItems, newIbanEntries])
  const failedChecks = [...filesByAccount.values()].filter(group => group[0].duplicateCheck === 'failed')
  const checking = fileItems.some(file => file.duplicateCheck === 'pending')

  const liveQualityByFile = useMemo(
    () => fileItems.map(fi => applyDuplicateOverrides(
      computeLiveImportQuality(
        fi.rows,
        fi.preview?.statement_year ?? null,
        fi.preview?.year_detected ?? true,
      ),
      fi.rows,
    )),
    [fileItems],
  )

  // ── S2: Sequential extraction ─────────────────────────────────────────────
  useEffect(() => {
    if (phase !== 'extracting') return
    const controller = new AbortController()

    async function runExtract() {
      const previews: (PreviewResponse | null)[] = Array.from(
        { length: initialFiles.length },
        () => null,
      )

      for (let i = 0; i < initialFiles.length; i++) {
        if (controller.signal.aborted) break
        setFileItems(prev => prev.map((fi, idx) => idx === i ? { ...fi, extractStatus: 'running' } : fi))
        try {
          const p = await previewImport(initialFiles[i])
          if (controller.signal.aborted) break
          previews[i] = p
          const txns = (p.transactions ?? []).map(tx => ({
            ...tx,
            account_ref: tx.account_ref || p.account_ref || '',
          }))
          setFileItems(prev => prev.map((fi, idx) =>
            idx === i ? {
              ...fi,
              extractStatus: 'done',
              preview: p,
              rows: txns.map((tx, rowIdx) => ({
                ...tx,
                _key: nextKey.current++,
                _originalCategory: tx.category,
                _qualityFlags: p.quality.row_flags.filter(flag => flag.row_index === rowIdx),
              })),
            } : fi
          ))
        } catch (e) {
          if (controller.signal.aborted) break
          setFileItems(prev => prev.map((fi, idx) =>
            idx === i ? { ...fi, extractStatus: 'error', extractError: friendlyError(e, t) } : fi
          ))
        }
      }

      if (controller.signal.aborted) return

      // With nothing extracted, "resolve" would be an empty step leading to a
      // disabled confirm button; the summary lists every file's error.
      if (previews.every(p => p === null)) {
        setPhase('summary')
        return
      }

      // Build newIbanEntries for unique new (unmatched) IBANs
      const ibanMap = new Map<string, NewIbanEntry>()
      for (const p of previews) {
        if (!p) continue
        const iban = p.detected_account_iban
        if (!iban || p.matched_account_id != null) continue
        if (!ibanMap.has(iban)) {
          ibanMap.set(iban, { iban, masked: p.detected_account_masked ?? iban, name: '', touched: false, openingBalance: '' })
        }
      }
      setNewIbanEntries([...ibanMap.values()])
      setPhase('resolve')
    }

    // StrictMode tears down its first effect before this paid request starts.
    queueMicrotask(runExtract)
    return () => controller.abort()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once per modal: re-running on a language change would restart the extraction and bill every file again

  const conflictingName = (entry: NewIbanEntry) => {
    const name = entry.name.trim()
    return accounts.some(account => account.name === name)
      || newIbanEntries.some(other => other.iban !== entry.iban && other.name.trim() === name)
  }
  function canProceedResolve() {
    if (newIbanEntries.some(e => e.name.trim() === '')) return false
    if (newIbanEntries.some(conflictingName)) return false
    if (newIbanEntries.some(e => isMalformed(e.openingBalance, parseAmount))) return false
    for (let i = 0; i < fileItems.length; i++) {
      const fi = fileItems[i]
      if (fi.extractStatus !== 'done' || !fi.preview) continue
      if (fi.preview.matched_account_id != null) continue
      if (fi.preview.detected_account_iban) continue
      if (!fi.resolvedAccountName.trim()) return false
      if (isNoIbanNew(i) && isMalformed(noIbanOpeningBalance[i] ?? '', parseAmount)) return false
    }
    return true
  }

  useEffect(() => {
    const timers = dupDebounceTimers.current
    return () => { for (const timer of timers) if (timer != null) clearTimeout(timer) }
  }, [])

  // The backend checks repeats within one request. Send all PDFs for the
  // destination together, in the same order that confirmation will save them.
  function runDuplicateCheck(fileIdx: number) {
    const { name: accountName } = resolveAccount(fileItems[fileIdx], newIbanEntries)
    const group = filesByAccount.get(accountName)
    if (!group) return
    const rows = group.flatMap(item => item.rows)
    const seq = (dupSeqCounters.current[fileIdx] ?? 0) + 1
    dupSeqCounters.current[fileIdx] = seq
    setFileItems(prev => prev.map(item => item.id === fileIdx
      ? { ...item, duplicateCheck: rows.length ? 'pending' : 'done' } : item))
    if (!rows.length) return

    checkDuplicates(accountName, rows.map(r => ({
      transaction_date: r.transaction_date,
      amount:           r.amount,
      description:      r.description,
      detail:           r.detail ?? null,
    }))).then(res => {
      if (dupSeqCounters.current[fileIdx] !== seq) return
      if (res.is_duplicate.length !== rows.length || res.is_duplicate.some(flag => typeof flag !== 'boolean')) {
        throw new Error(t.importCheckFailed)
      }
      const duplicates = new Set(rows.filter((_, i) => res.is_duplicate[i]).map(row => row._key))
      setFileItems(prev => prev.map(item =>
        item.reviewedAccount !== accountName ? item : {
          ...item,
          duplicateCheck: 'done',
          rows: item.rows.map(r => ({
            ...r,
            isDuplicate: !r.allow_duplicate && duplicates.has(r._key),
          })),
        }
      ))
    }).catch(() => {
      if (dupSeqCounters.current[fileIdx] === seq) {
        setFileItems(prev => prev.map(item => item.id === fileIdx ? { ...item, duplicateCheck: 'failed' } : item))
      }
    })
  }
  // The debounce in updateRow fires after later edits: it must see this render's rows
  useLayoutEffect(() => { runDupCheckRef.current = runDuplicateCheck })

  function handleResolveContinue() {
    setResolveAttempted(true)
    if (!canProceedResolve()) return

    // Overrides are only valid for the reviewed account and transaction.
    setFileItems(current => current.map(file => {
      const { name } = resolveAccount(file, newIbanEntries)
      if (!name) return file
      return {
        ...file,
        duplicateCheck: undefined,
        reviewedAccount: name,
        rows: file.reviewedAccount === name ? file.rows
          : file.rows.map(row => ({ ...row, account_ref: name, isDuplicate: false, allow_duplicate: false })),
      }
    }))
    for (const group of filesByAccount.values()) runDuplicateCheck(group[0].id)

    setPhase('preview')
  }

  function backToAccounts() {
    for (const item of fileItems) {
      const timer = dupDebounceTimers.current[item.id]
      if (timer != null) clearTimeout(timer)
      dupSeqCounters.current[item.id] = (dupSeqCounters.current[item.id] ?? 0) + 1
    }
    setResolveAttempted(false)
    setPhase('resolve')
  }

  // ── Accordion groups (derived from resolved fileItems) ────────────────────
  const accountGroups = useMemo<AccountGroup[]>(() => {
    const groups = new Map<string, AccountGroup>()
    fileItems.forEach((fi, idx) => {
      if (fi.extractStatus !== 'done') return
      const { name } = resolveAccount(fi, newIbanEntries)
      const iban = fi.preview?.detected_account_iban
      const key = iban ?? `manual:${idx}`
      const maskedIban = fi.preview?.detected_account_masked ?? null
      if (!groups.has(key)) {
        groups.set(key, { key, displayName: name || fi.file.name, maskedIban, fileIndices: [] })
      }
      groups.get(key)!.fileIndices.push(idx)
    })
    return [...groups.values()]
  }, [fileItems, newIbanEntries])

  useEffect(() => {
    const newKeys = accountGroups
      .map(group => group.key)
      .filter(key => !initializedOpenGroupKeys.current.has(key))
    if (newKeys.length === 0) return

    newKeys.forEach(key => initializedOpenGroupKeys.current.add(key))
    setOpenGroups(prev => {
      const next = new Set(prev)
      newKeys.forEach(key => next.add(key))
      return next
    })
  }, [accountGroups])

  // ── Row editing ───────────────────────────────────────────────────────────
  function updateRow(fileIdx: number, key: number, patch: Partial<Omit<EditRow, '_key'>>) {
    const isDedupField = 'transaction_date' in patch || 'amount' in patch || 'description' in patch || 'detail' in patch
    setFileItems(prev => prev.map((fi, i) =>
      i === fileIdx
        ? {
            ...fi,
            rows: fi.rows.map(r =>
              r._key === key
                ? {
                    ...r,
                    ...patch,
                    ...(isDedupField ? { isDuplicate: false, allow_duplicate: false } : {}),
                  }
                : r
            ),
          }
        : fi
    ))
    if (isDedupField && phase === 'preview') scheduleCheck(fileIdx)
  }

  function scheduleCheck(editedIndex: number) {
    const { name } = resolveAccount(fileItems[editedIndex], newIbanEntries)
    const group = filesByAccount.get(name)
    if (!group) return
    const fileIdx = group[0].id
    dupSeqCounters.current[fileIdx] = (dupSeqCounters.current[fileIdx] ?? 0) + 1
    setFileItems(prev => prev.map(item => item.id === fileIdx ? { ...item, duplicateCheck: 'pending' } : item))
    const existing = dupDebounceTimers.current[fileIdx]
    if (existing != null) clearTimeout(existing)
    dupDebounceTimers.current[fileIdx] = setTimeout(() => {
      dupDebounceTimers.current[fileIdx] = null
      runDupCheckRef.current(fileIdx)
    }, 400)
  }

  function deleteRow(fileIdx: number, key: number) {
    setFileItems(prev => prev.map((fi, i) =>
      i === fileIdx ? { ...fi, rows: fi.rows.filter(r => r._key !== key) } : fi
    ))
    scheduleCheck(fileIdx)
  }

  function addBlankRow(fileIdx: number, accountRef: string) {
    const today = todayIso()
    setFileItems(prev => prev.map((fi, i) =>
      i === fileIdx
        ? {
            ...fi, rows: [...fi.rows, {
              _key: nextKey.current++,
              _originalCategory: 'Other',
              transaction_date: today,
              amount: -0.01,
              currency: 'EUR',
              description: '',
              raw_line: null,
              category: 'Other',
              category_confidence: null,
              account_ref: accountRef,
              balance_after: null,
              tags: [],
              merchant: null,
            }],
          }
        : fi
    ))
    scheduleCheck(fileIdx)
  }

  // ── S5: Confirm all ───────────────────────────────────────────────────────
  async function handleConfirmAll(retryId?: number) {
    if (phase !== (retryId == null ? 'preview' : 'summary') || checking || failedChecks.length) return
    setPhase('confirming')
    const dbTagNames = new Set(allTags.map(tag => tag.name))
    const snapshot = fileItems

    for (let i = 0; i < snapshot.length; i++) {
      const fi = snapshot[i]
      if (retryId != null && (fi.id !== retryId || fi.confirmStatus !== 'error')) continue
      if (fi.extractStatus !== 'done' || !fi.preview || !fi.rows.length) continue

      const { name: accountName, number: accountNumber } = resolveAccount(fi, newIbanEntries)

      setFileItems(prev => prev.map((item, idx) =>
        idx === i ? { ...item, confirmStatus: 'running', confirmError: null } : item
      ))

      try {
        const suggestedMap = Object.fromEntries(
          (fi.preview.suggested_tags ?? []).map(s => [s.name, s.color])
        )
        const tag_colors: Record<string, string> = {}
        for (const row of fi.rows) {
          for (const tagName of row.tags) {
            if (!dbTagNames.has(tagName) && !(tagName in tag_colors)) {
              tag_colors[tagName] = suggestedMap[tagName] ?? paletteColor(tagName)
            }
          }
        }

        let source_pdf_base64: string | undefined
        try {
          source_pdf_base64 = await readFileAsBase64(fi.file)
        } catch {
          setFileItems(prev => prev.map(item => item.id === i ? { ...item, originalUnavailable: true } : item))
        }

        // Resolve opening_balance for new accounts only
        let opening_balance: number | null = null
        if (fi.preview.matched_account_id == null) {
          if (fi.preview.detected_account_iban) {
            const ibanEntry = newIbanEntries.find(e => e.iban === accountNumber)
            const raw = ibanEntry?.openingBalance.trim() ?? ''
            if (raw !== '') opening_balance = parseAmount(raw)
          } else if (isNoIbanNew(i)) {
            const raw = (noIbanOpeningBalance[i] ?? '').trim()
            if (raw !== '') opening_balance = parseAmount(raw)
          }
        }

        const payload: ConfirmRequest = {
          account_name: accountName,
          source_filename: fi.file.name,
          transactions: fi.rows.map(toImportTxn),
          ...(Object.keys(tag_colors).length > 0 ? { tag_colors } : {}),
          ...(accountNumber ? { account_number: accountNumber } : {}),
          ...(source_pdf_base64 ? { source_pdf_base64 } : {}),
          ...(opening_balance != null && Number.isFinite(opening_balance) ? { opening_balance } : {}),
        }

        const result = await confirmImport(payload)
        setFileItems(prev => prev.map((item, idx) =>
          idx === i ? { ...item, confirmStatus: 'done', confirmResult: result } : item
        ))
      } catch (e) {
        setFileItems(prev => prev.map((item, idx) =>
          idx === i ? { ...item, confirmStatus: 'error', confirmError: friendlyError(e, t) } : item
        ))
      }
    }

    setPhase('summary')
  }

  // ── S6: Close & notify parent ─────────────────────────────────────────────
  function handleClose() {
    // Nothing reached the server, so there is no result to report or refetch.
    if (!fileItems.some(fi => fi.confirmStatus === 'done')) {
      onClose()
      return
    }
    const doneItems = fileItems.filter(fi => fi.confirmStatus === 'done' && fi.confirmResult)
    const aggregate: ImportResult = {
      import_run_id: 0,
      num_parsed: doneItems.length,
      num_inserted: doneItems.reduce((s, fi) => s + (fi.confirmResult?.num_inserted ?? 0), 0),
      num_duplicates: doneItems.reduce((s, fi) => s + (fi.confirmResult?.num_duplicates ?? 0), 0),
    }
    onSuccess(aggregate)
  }

  const isBlocking = phase === 'extracting' || phase === 'confirming'
  const summaryTitle = fileItems.some(fi => fi.confirmStatus === 'done')
    ? t.batchSummaryTitle
    : t.batchSummaryFailedTitle

  function getModalTitle(): string {
    switch (phase) {
      case 'cap-exceeded':  return t.modalTitleUpload
      case 'extracting':    return t.batchExtractingTitle
      case 'resolve':       return t.batchResolveTitle
      case 'preview':       return t.batchPreviewTitle
      case 'confirming':    return t.batchConfirmingTitle
      case 'summary':       return summaryTitle
    }
  }

  // ── Phase renderers ───────────────────────────────────────────────────────

  function renderCapExceeded() {
    return (
      <div className="batch-cap-exceeded">
        <div className="batch-cap-exceeded-icon"><IconBan size={32} /></div>
        <div className="batch-cap-exceeded-title">
          {t.batchCapBlocked(initialFiles.length)}
        </div>
        <div className="batch-cap-exceeded-body">
          {t.batchCapBlocked(initialFiles.length)}
        </div>
      </div>
    )
  }

  function renderExtracting() {
    const done = fileItems.filter(fi => fi.extractStatus === 'done' || fi.extractStatus === 'error').length
    const total = fileItems.length
    return (
      <div className="batch-progress-wrap">
        {initialFiles.length > SOFT_CAP && (
          <div className="batch-cap-warning">
            <IconAlert size={15} /> {t.batchCapWarning(initialFiles.length)}
          </div>
        )}
        <div className="batch-extract-header">
          <div className="spinner spinner--sm" />
          <span className="batch-progress-label" aria-live="polite">
            {t.batchFileProgress(Math.min(done + 1, total), total)}
          </span>
        </div>
        <ul className="batch-file-list">
          {fileItems.map(fi => (
            <li key={fi.id} className="batch-file-row">
              <span className="batch-file-icon">
                {fi.extractStatus === 'running' && <div className="spinner spinner--sm" />}
                {fi.extractStatus === 'done'    && <span className="batch-file-icon--done"><IconCheck size={14} /></span>}
                {fi.extractStatus === 'error'   && <span className="batch-file-icon--error"><IconClose size={14} /></span>}
                {fi.extractStatus === 'pending' && <span className="batch-file-icon--pending" aria-hidden="true" />}
              </span>
              <span className="batch-file-name">{fi.file.name}</span>
              {fi.extractStatus === 'error' && fi.extractError && (
                <span className="batch-file-error" title={fi.extractError}>{fi.extractError}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
    )
  }

  function renderResolve() {
    // Collect unique auto-matched IBANs for display
    const matchedEntries: { masked: string; name: string }[] = []
    const seenMatched = new Set<string>()
    for (const fi of fileItems) {
      const p = fi.preview
      if (!p || fi.extractStatus !== 'done') continue
      if (p.matched_account_id != null && p.matched_account_name) {
        const key = String(p.matched_account_id)
        if (!seenMatched.has(key)) {
          seenMatched.add(key)
          matchedEntries.push({ masked: p.detected_account_masked ?? '', name: p.matched_account_name })
        }
      }
    }

    // No-IBAN files (need per-file manual input)
    const noIbanFiles = fileItems
      .map((fi, idx) => ({ fi, idx }))
      .filter(({ fi }) => fi.extractStatus === 'done' && fi.preview && fi.preview.matched_account_id == null && !fi.preview.detected_account_iban)

    return (
      <div className="batch-resolve-section">
        <div className="batch-resolve-list">
          {matchedEntries.map(e => (
            <div key={e.name} className="batch-resolve-matched-banner">
              <IconCheck size={14} /> {e.masked ? t.importDetectedAccount(e.masked, e.name) : e.name}
            </div>
          ))}

          {newIbanEntries.map((entry, i) => {
            const showErr = resolveAttempted && (!entry.name.trim() || conflictingName(entry))
            return (
              <div key={entry.iban} className="batch-resolve-new-iban-group">
                <div className="batch-resolve-iban-banner">
                  {t.importNewAccountDetected(entry.masked)}
                </div>
                <div className="form-group" style={{ marginTop: 8 }}>
                  <label htmlFor={`iban-name-${i}`}>
                    {t.batchResolveNewIbanName} <span className="rules-required">*</span>
                  </label>
                  <input
                    id={`iban-name-${i}`}
                    type="text"
                    className={`form-input${showErr ? ' form-input--error' : ''}`}
                    placeholder={t.modalAccountPlaceholder}
                    value={entry.name}
                    onChange={e => setNewIbanEntries(prev =>
                      prev.map((en, j) => j === i ? { ...en, name: e.target.value, touched: true } : en)
                    )}
                    onBlur={() => setNewIbanEntries(prev =>
                      prev.map((en, j) => j === i ? { ...en, touched: true } : en)
                    )}
                    // eslint-disable-next-line jsx-a11y/no-autofocus -- the resolve step replaces the modal body on its own once extraction ends, so focus would otherwise drop to the document body
                    autoFocus={i === 0 && matchedEntries.length === 0}
                  />
                  {showErr && (
                    <span className="form-field-error">{entry.name.trim() ? t.accountsCreateErr409 : t.modalAccountRequired}</span>
                  )}
                </div>
                <div className="form-group" style={{ marginTop: 8 }}>
                  <label htmlFor={`iban-opening-${i}`}>{t.importOpeningBalanceLabel}</label>
                  <NumericInput
                    id={`iban-opening-${i}`}
                    placeholder="0.00"
                    value={entry.openingBalance}
                    onChange={text => setNewIbanEntries(prev =>
                      prev.map((en, j) => j === i ? { ...en, openingBalance: text } : en)
                    )}
                    error={isMalformed(entry.openingBalance, parseAmount) ? t.formInvalidNumber : null}
                    showError={resolveAttempted}
                  />
                  <span className="form-field-hint" style={{ display: 'block', marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                    {t.importOpeningBalanceHelpText}
                  </span>
                  <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                    {t.importOpeningBalanceHint}
                  </span>
                </div>
              </div>
            )
          })}

          {noIbanFiles.map(({ fi, idx }) => {
            const isNew = noIbanNewMode[idx] ?? false
            const showErr = resolveAttempted && !fi.resolvedAccountName.trim()
            return (
              <div key={idx} className="batch-resolve-manual-group">
                <div className="batch-resolve-manual-label">
                  {t.batchResolveManualFile(fi.file.name)}
                </div>
                {accounts.length === 0 ? (
                  <div className="form-group">
                    <input
                      type="text"
                      aria-label={t.filterAccount}
                      className={`form-input${showErr ? ' form-input--error' : ''}`}
                      placeholder={t.modalAccountPlaceholder}
                      value={fi.resolvedAccountName}
                      onChange={e => setFileItems(prev =>
                        prev.map((item, i) => i === idx ? { ...item, resolvedAccountName: e.target.value } : item)
                      )}
                    />
                    {showErr && <span className="form-field-error">{t.modalAccountRequired}</span>}
                    <div style={{ marginTop: 8 }}>
                      <label htmlFor={`noiban-opening-${idx}`} style={{ fontSize: 13 }}>{t.importOpeningBalanceLabel}</label>
                      <NumericInput
                        id={`noiban-opening-${idx}`}
                        placeholder="0.00"
                        style={{ marginTop: 4 }}
                        value={noIbanOpeningBalance[idx] ?? ''}
                        onChange={text => setNoIbanOpeningBalance(prev => ({ ...prev, [idx]: text }))}
                        error={isMalformed(noIbanOpeningBalance[idx] ?? '', parseAmount) ? t.formInvalidNumber : null}
                        showError={resolveAttempted}
                      />
                      <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                        {t.importOpeningBalanceHelpText}
                      </span>
                      <span style={{ display: 'block', marginTop: 2, fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                        {t.importOpeningBalanceHint}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="form-group">
                    <select
                      aria-label={t.filterAccount}
                      className={`form-input${showErr && !isNew ? ' form-input--error' : ''}`}
                      value={isNew ? '__new__' : fi.resolvedAccountName}
                      onChange={e => {
                        if (e.target.value === '__new__') {
                          setNoIbanNewMode(prev => ({ ...prev, [idx]: true }))
                          setFileItems(prev => prev.map((item, i) => i === idx ? { ...item, resolvedAccountName: '' } : item))
                        } else {
                          setNoIbanNewMode(prev => ({ ...prev, [idx]: false }))
                          setFileItems(prev => prev.map((item, i) => i === idx ? { ...item, resolvedAccountName: e.target.value } : item))
                        }
                      }}
                    >
                      <option value="">{t.modalAccountPlaceholder}</option>
                      {accounts.map(a => <option key={a.id} value={a.name}>{a.name}</option>)}
                      <option value="__new__">{t.modalAccountNew}</option>
                    </select>
                    {isNew && (
                      <>
                        <input
                          type="text"
                          aria-label={t.accountsCreateLabelName}
                          className={`form-input${showErr ? ' form-input--error' : ''}`}
                          style={{ marginTop: 4 }}
                          placeholder={t.modalAccountPlaceholder}
                          value={fi.resolvedAccountName}
                          onChange={e => setFileItems(prev =>
                            prev.map((item, i) => i === idx ? { ...item, resolvedAccountName: e.target.value } : item)
                          )}
                          // eslint-disable-next-line jsx-a11y/no-autofocus -- revealed by the user choosing "new account", and the name is the next thing they must type
                          autoFocus
                        />
                        <div style={{ marginTop: 8 }}>
                          <label htmlFor={`noiban-opening-${idx}`} style={{ fontSize: 13 }}>{t.importOpeningBalanceLabel}</label>
                          <NumericInput
                            id={`noiban-opening-${idx}`}
                            placeholder="0.00"
                            style={{ marginTop: 4 }}
                            value={noIbanOpeningBalance[idx] ?? ''}
                            onChange={text => setNoIbanOpeningBalance(prev => ({ ...prev, [idx]: text }))}
                            error={isMalformed(noIbanOpeningBalance[idx] ?? '', parseAmount) ? t.formInvalidNumber : null}
                            showError={resolveAttempted}
                          />
                          <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                            {t.importOpeningBalanceHelpText}
                          </span>
                          <span style={{ display: 'block', marginTop: 2, fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                            {t.importOpeningBalanceHint}
                          </span>
                        </div>
                      </>
                    )}
                    {showErr && <span className="form-field-error">{t.modalAccountRequired}</span>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  function renderPreview() {
    return (
      <div className="batch-accordion" role="list">
        {accountGroups.map(group => {
          const isOpen = openGroups.has(group.key)
          const groupFiles = group.fileIndices.map(i => fileItems[i])
          const totalTxns = groupFiles.reduce((s, fi) => s + fi.rows.length, 0)
          const dupCount = group.fileIndices.reduce((s, fileIdx) => s + duplicateRowCount(liveQualityByFile[fileIdx]), 0)
          const headerId = `group-hdr-${group.fileIndices[0]}`
          const bodyId   = `group-body-${group.fileIndices[0]}`
          return (
            <div key={group.key} className="batch-accordion-item" role="listitem">
              <button
                id={headerId}
                type="button"
                className="batch-accordion-header"
                aria-expanded={isOpen}
                aria-controls={bodyId}
                onClick={() => setOpenGroups(prev => {
                  const next = new Set(prev)
                  if (isOpen) next.delete(group.key)
                  else next.add(group.key)
                  return next
                })}
              >
                <IconChevronRight size={14} className={`batch-accordion-chevron${isOpen ? ' batch-accordion-chevron--open' : ''}`} />
                <span className="batch-accordion-label">
                  <strong>{group.displayName}</strong>
                  {group.maskedIban && (
                    <span style={{ marginLeft: 8, fontWeight: 400, color: 'var(--text-muted)', fontSize: 13 }}>
                      {group.maskedIban}
                    </span>
                  )}
                </span>
                <span className="batch-accordion-meta">
                  {t.batchPreviewGroup(group.fileIndices.length, totalTxns)}
                  {dupCount > 0 && (
                    <span className="batch-dup-badge">{t.importDuplicateCount(dupCount)}</span>
                  )}
                </span>
              </button>

              {isOpen && (
                <div id={bodyId} className="batch-accordion-body" aria-labelledby={headerId}>
                  {group.fileIndices.map((fileIdx, _fi_i) => {
                    const fi = fileItems[fileIdx]
                    const showSep = group.fileIndices.length > 1
                    const { name: resolvedName } = resolveAccount(fi, newIbanEntries)
                    const yearWarning = fi.preview
                      ? (fi.preview.year_detected === false || fi.preview.statement_year == null)
                      : false
                    return (
                      <div key={fileIdx}>
                        {showSep && (
                          <div className="batch-file-sep" aria-hidden="true">
                            {t.batchPreviewFileSep(fi.file.name)}
                          </div>
                        )}
                        <div className="batch-accordion-file-content">
                          <ImportQualityPanel liveQuality={liveQualityByFile[fileIdx]} t={t} />
                          <ImportPreviewTable
                            rows={fi.rows}
                            categories={categories}
                            allTags={allTags}
                            suggestedColors={Object.fromEntries((fi.preview?.suggested_tags ?? []).map(s => [s.name, s.color]))}
                            onUpdateRow={(key, patch) => updateRow(fileIdx, key, patch)}
                            onDeleteRow={key => deleteRow(fileIdx, key)}
                            onAddBlankRow={() => addBlankRow(fileIdx, resolvedName)}
                            onCreateRule={row => setCreateRuleRow(row)}
                            showYearWarning={yearWarning}
                            liveQuality={liveQualityByFile[fileIdx]}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
    )
  }

  function renderConfirming() {
    const done = fileItems.filter(fi => fi.confirmStatus === 'done' || fi.confirmStatus === 'error').length
    const total = fileItems.filter(fi => fi.extractStatus === 'done' && fi.rows.length).length
    return (
      <div className="batch-progress-wrap">
        <div className="batch-extract-header">
          <div className="spinner spinner--sm" />
          <span className="batch-progress-label" aria-live="polite">
            {t.batchConfirmFileProgress(Math.min(done + 1, total), total)}
          </span>
        </div>
        <ul className="batch-file-list">
          {fileItems.map(fi => {
            if (fi.extractStatus !== 'done' || !fi.rows.length) return null
            return (
              <li key={fi.id} className="batch-file-row">
                <span className="batch-file-icon">
                  {fi.confirmStatus === 'running' && <div className="spinner spinner--sm" />}
                  {fi.confirmStatus === 'done'    && <span className="batch-file-icon--done"><IconCheck size={14} /></span>}
                  {fi.confirmStatus === 'error'   && <span className="batch-file-icon--error"><IconClose size={14} /></span>}
                  {fi.confirmStatus === 'pending' && <span className="batch-file-icon--pending" aria-hidden="true" />}
                </span>
                <span className="batch-file-name">{fi.file.name}</span>
                {fi.confirmStatus === 'error' && fi.confirmError && (
                  <span className="batch-file-error" title={fi.confirmError}>{fi.confirmError}</span>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  function renderSummary() {
    const doneItems   = fileItems.filter(fi => fi.confirmStatus === 'done')
    const errorItems  = fileItems.filter(fi => fi.confirmStatus === 'error' || fi.extractStatus === 'error')
    const totalInserted = doneItems.reduce((s, fi) => s + (fi.confirmResult?.num_inserted ?? 0), 0)
    const totalDupes    = doneItems.reduce((s, fi) => s + (fi.confirmResult?.num_duplicates ?? 0), 0)
    const proposals = doneItems.reduce((sum, fi) => sum + (fi.confirmResult?.transfer_proposals ?? 0), 0)

    return (
      <div className="batch-summary-section">
        <div className="batch-summary-title">{summaryTitle}</div>
        <div className="batch-summary-totals">
          <div className="batch-summary-total-row"><IconFileText size={15} /> <strong>{t.batchSummaryStmts(doneItems.length)}</strong></div>
          <div className="batch-summary-total-row"><IconCheck size={15} /> <strong>{t.batchSummaryNewTx(totalInserted)}</strong></div>
          <div className="batch-summary-total-row"><IconRefresh size={15} /> <strong>{t.batchSummaryDupes(totalDupes)}</strong></div>
          {errorItems.length > 0 && (
            <div className="batch-summary-total-row batch-summary-total-row--error"><IconAlert size={15} /> <strong>{t.batchSummaryErrors(errorItems.length)}</strong></div>
          )}
        </div>

        {proposals > 0 && (
          <p role="status">
            {t.transfers.newPairs(proposals)}{' '}
            <Link to={transferLink('pending')} onClick={handleClose}>{t.transfers.review}</Link>
          </p>
        )}
        {doneItems.some(fi => fi.confirmResult?.summary_job_id != null) && (
          <p role="status">
            {t.importSummaryQueued}{' '}
            <Link to="/settings/notifications#import-summaries" onClick={handleClose}>{t.importSummaryViewStatus}</Link>
          </p>
        )}
        <div className="batch-detail-title">{t.previewColDesc}</div>
        <ul className="batch-detail-list">
          {fileItems.map(fi => {
            if (fi.confirmStatus === 'done' && fi.confirmResult) {
              return (
                <li key={fi.id} className="batch-detail-row batch-detail-row--done">
                  {t.batchSummaryFileDone(fi.file.name, fi.confirmResult.num_inserted, fi.confirmResult.num_duplicates)}
                  {fi.originalUnavailable && <p className="form-hint">{t.importOriginalUnavailable}</p>}
                </li>
              )
            }
            if (fi.confirmStatus === 'error') {
              return (
                <li key={fi.id} className="batch-detail-row batch-detail-row--error">
                  {t.batchSummaryFileError(fi.file.name, fi.confirmError ?? '')}
                  <button type="button" className="btn-secondary" onClick={() => handleConfirmAll(fi.id)}>
                    {t.batchRetryFile}
                  </button>
                </li>
              )
            }
            if (fi.extractStatus === 'error') {
              return (
                <li key={fi.id} className="batch-detail-row batch-detail-row--error">
                  {t.batchSummaryFileError(fi.file.name, fi.extractError ?? '')}
                </li>
              )
            }
            return null
          })}
        </ul>
      </div>
    )
  }

  // ── Footer buttons ────────────────────────────────────────────────────────
  function renderFooter() {
    if (phase === 'extracting' || phase === 'confirming') return null

    if (phase === 'cap-exceeded') {
      return <button className="btn-secondary" onClick={onClose}>{t.modalBtnCancel}</button>
    }

    if (phase === 'resolve') {
      return (
        <>
          <button className="btn-secondary" onClick={onClose}>{t.modalBtnCancel}</button>
          <button
            className="btn-primary"
            onClick={handleResolveContinue}
          >
            {t.modalBtnContinue}
          </button>
        </>
      )
    }

    if (phase === 'preview') {
      const rows = fileItems.flatMap(fi => fi.rows)
      const duplicates = liveQualityByFile.reduce((n, file) => n + duplicateRowCount(file), 0)
      return (
        <>
          <div className="batch-review-total">
            <ImportTotals rows={rows} label={t.importBatchTotal} />
            <span>{t.importAllRows}</span>
            {checking ? <span role="status">{t.loading}</span> : failedChecks.length > 0 ? (
              <span role="alert" className="import-error">{t.importCheckFailed}{' '}
                <button type="button" className="btn-secondary" onClick={() => failedChecks.forEach(group => runDuplicateCheck(group[0].id))}>
                  {t.wizardRetry}
                </button>
              </span>
            ) : <strong>{t.importQualityDuplicates(duplicates)}</strong>}
          </div>
          <button type="button" className="btn-secondary" onClick={backToAccounts}>{t.importBack}</button>
          <button
            className="btn-primary"
            onClick={() => handleConfirmAll()}
            disabled={rows.length === 0 || checking || failedChecks.length > 0}
          >
            {t.batchConfirmAllBtn(rows.length)}
          </button>
        </>
      )
    }

    if (phase === 'summary') {
      return (
        <button className="btn-primary" onClick={handleClose}>
          {t.toastClose}
        </button>
      )
    }

    return null
  }

  // ── Render ────────────────────────────────────────────────────────────────
  const footer = renderFooter()
  return (
    <>
      <Modal onDismiss={handleClose} disabled={isBlocking} labelledBy="batch-modal-title" className="modal-wide">

          <div className="modal-header">
            <h2 className="modal-title" id="batch-modal-title">{getModalTitle()}</h2>
            <button
              className="modal-close"
              onClick={handleClose}
              disabled={isBlocking}
              aria-label={t.modalClose}
            >
              <IconClose size={16} />
            </button>
          </div>

          <div className="modal-body" key={phase}>
            <ImportSteps current={phase === 'summary' ? 3 : phase === 'resolve' ? 1 : phase === 'preview' || phase === 'confirming' ? 2 : 0} />
            {phase === 'cap-exceeded' && renderCapExceeded()}
            {phase === 'extracting'   && renderExtracting()}
            {phase === 'resolve'      && renderResolve()}
            {phase === 'preview'      && renderPreview()}
            {phase === 'confirming'   && renderConfirming()}
            {phase === 'summary'      && renderSummary()}
          </div>

          {footer && (
            <div className={`modal-footer${phase === 'preview' ? ' batch-review-footer' : ''}`}>
              {footer}
            </div>
          )}

      </Modal>

      {createRuleRow && (
        <RuleFormModal
          initialValues={{
            description_mode:  'contains',
            description_value: createRuleRow.description,
            set_category:      createRuleRow.category,
            set_merchant:      createRuleRow.merchant,
            add_tags:          createRuleRow.tags,
          }}
          categories={categories}
          availableTags={allTags}
          onSave={(_, applied) => { setCreateRuleRow(null); showToast(applied == null ? t.createRuleToast : t.rulesSaveAndApplyToast(applied)) }}
          onClose={() => setCreateRuleRow(null)}
        />
      )}

    </>
  )
}
