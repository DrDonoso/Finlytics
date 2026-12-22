import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ChangeEvent, ComponentType } from 'react'
import { useT } from '../i18n'
import type { Dict } from '../i18n'
import { exportBackup, importBackup } from '../api/client'
import type { BackupDocument, BackupExportSelection, BackupImportSummary } from '../api/types'
import { IconReceipt, IconBank, IconFolder, IconTag, IconSettings, IconTrendingUp, type IconProps } from '../components/icons'
import { todayIso } from '../utils/dates'
import ConfirmDialog from '../components/ConfirmDialog'
import { errorMessage } from '../api/errors'

const BACKUP_SECTIONS: Array<{ key: keyof BackupExportSelection; label: keyof Dict; icon: ComponentType<IconProps> }> = [
  { key: 'transactions', label: 'backupSectionTransactions', icon: IconReceipt },
  { key: 'accounts', label: 'backupSectionAccounts', icon: IconBank },
  { key: 'categories', label: 'backupSectionCategories', icon: IconFolder },
  { key: 'tags', label: 'backupSectionTags', icon: IconTag },
  { key: 'rules', label: 'backupSectionRules', icon: IconSettings },
  { key: 'investments', label: 'backupSectionInvestments', icon: IconTrendingUp },
]

const BACKUP_SECTION_ICON_BY_KEY = Object.fromEntries(
  BACKUP_SECTIONS.map(section => [section.key, section.icon]),
) as Record<keyof BackupExportSelection, ComponentType<IconProps>>

const DEFAULT_SELECTION: BackupExportSelection = {
  accounts: true,
  categories: true,
  tags: true,
  transactions: true,
  rules: true,
  investments: true,
}

function isBackupDocument(data: unknown): data is BackupDocument {
  return Boolean(
    data
    && typeof data === 'object'
    && 'finlytics_backup_version' in data
    && 'exported_at' in data,
  )
}

function SummaryItem({ label, value, tone }: { label: string; value: number; tone: 'positive' | 'neutral' | 'update' }) {
  return (
    <li>
      {label}: <strong className={`backup-summary-count backup-summary-count--${tone}`}>{value}</strong>
    </li>
  )
}

function SectionIcon({ sectionKey }: { sectionKey: keyof BackupExportSelection }) {
  const Icon = BACKUP_SECTION_ICON_BY_KEY[sectionKey]
  return <Icon className="nav-icon" size={16} />
}

export default function BackupPage() {
  const { t } = useT()
  const client = useQueryClient()

  const [selection, setSelection] = useState<BackupExportSelection>(DEFAULT_SELECTION)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<BackupDocument | null>(null)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [importSummary, setImportSummary] = useState<BackupImportSummary | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const hasSelectedExportSection = Object.values(selection).some(Boolean)

  function toggleSection(key: keyof BackupExportSelection) {
    setSelection(prev => ({ ...prev, [key]: !prev[key] }))
  }

  async function handleExport(sections = selection) {
    if (!Object.values(sections).some(Boolean)) {
      setExportError(t.backupSelectAtLeastOne)
      return
    }

    setExporting(true)
    setExportError(null)
    try {
      const data = await exportBackup(sections)
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `finlytics-backup-${todayIso()}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (e) {
      setExportError(errorMessage(e, t))
    } finally {
      setExporting(false)
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    setImportError(null)
    setImportSummary(null)
    setSelectedFile(e.target.files?.[0] ?? null)
  }

  async function reviewImport() {
    if (!selectedFile) return

    setImportError(null)
    setImportSummary(null)

    setImporting(true)
    try {
      const text = await selectedFile.text()
      const data: unknown = JSON.parse(text)
      if (isBackupDocument(data)) {
        setPreview(data)
      } else {
        setImportError(t.backupErrorInvalidShape)
        clearSelectedFile()
      }
    } catch (error) {
      setImportError(error instanceof SyntaxError ? t.backupErrorInvalidJson : t.backupUnreadable)
      clearSelectedFile()
    } finally {
      setImporting(false)
    }
  }

  async function handleImport() {
    if (!preview || importing) return
    setImporting(true)
    try {
      const summary = await importBackup(preview)
      setImportSummary(summary)
      void client.invalidateQueries()
    } catch (e) {
      setImportError(errorMessage(e, t))
    } finally {
      setPreview(null)
      setImporting(false)
      clearSelectedFile()
    }
  }

  function clearSelectedFile() {
    setSelectedFile(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  return (
    <div className="backup-page card settings-card">
      <h2 className="settings-section-title">{t.backupPageTitle}</h2>
      <p className="backup-intro">{t.backupIntro}</p>

      <div className="backup-section">
        <h3 className="backup-section-title">{t.backupExportTitle}</h3>
        <p className="backup-section-copy">{t.backupExportSectionIntro}</p>
        <div className="backup-checkbox-grid">
          {BACKUP_SECTIONS.map(section => (
            <label key={section.key} className="backup-checkbox">
              <input
                type="checkbox"
                checked={selection[section.key]}
                onChange={() => toggleSection(section.key)}
                disabled={exporting}
              />
              <SectionIcon sectionKey={section.key} />
              <span>{t[section.label] as string}</span>
            </label>
          ))}
        </div>
        <p className="backup-note">{t.backupIndexaTokenNote}</p>
        <div className="backup-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={() => void handleExport()}
            disabled={exporting || !hasSelectedExportSection}
          >
            {exporting ? t.backupExporting : t.backupExportBtn}
          </button>
        </div>
        {exportError && <div className="import-error" style={{ marginTop: 8 }}>{exportError}</div>}
      </div>

      <div className="backup-section">
        <h3 className="backup-section-title">{t.backupImportTitle}</h3>
        <p className="backup-section-copy">{t.backupImportIntro}</p>
        <div className="backup-actions">
          <label className="backup-file-label">
            <span className={`btn-primary${importing ? ' disabled' : ''}`}>
              {t.backupImportBtn}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="backup-file-input"
              onChange={handleFileChange}
              disabled={importing}
            />
          </label>
          <span className="backup-file-name">
            {selectedFile ? `${t.backupImportSelectedFile}: ${selectedFile.name}` : t.backupImportNoFile}
          </span>
          <button
            type="button"
            className="btn-primary"
            onClick={reviewImport}
            disabled={importing || !selectedFile}
          >
            {importing ? t.backupImporting : t.backupImportSubmitBtn}
          </button>
        </div>
        {importError && <div className="import-error" style={{ marginTop: 8 }}>{importError}</div>}
        {preview && selectedFile && (
          <ConfirmDialog
            title={t.backupImportTitle}
            action={t.backupImportSubmitBtn}
            pending={importing || exporting}
            onCancel={() => setPreview(null)}
            onConfirm={handleImport}
          >
            <strong>{selectedFile.name}</strong>
            <p>{t.backupContents}: {BACKUP_SECTIONS.filter(({ key }) => preview[key] != null).map(({ label }) => String(t[label])).join(', ') || '—'}</p>
            <p>{t.backupImportConfirm}</p>
            <button type="button" className="btn-secondary" disabled={importing || exporting} onClick={() => void handleExport(DEFAULT_SELECTION)}>
              {t.backupBeforeChange}
            </button>
            {exportError && <p role="alert">{exportError}</p>}
          </ConfirmDialog>
        )}
        {importSummary && (
          <div className="backup-summary">
            <h4 className="backup-summary-title">{t.backupSummaryTitle}</h4>
            <div className="backup-summary-grid">
              <section className="backup-summary-section">
                <h5><SectionIcon sectionKey="accounts" /> {t.backupSectionAccounts}</h5>
                <ul className="backup-summary-list">
                  <SummaryItem label={t.backupSummaryAccountsCreated} value={importSummary.accounts_created} tone="positive" />
                  <SummaryItem label={t.backupSummaryAccountsExisting} value={importSummary.accounts_existing} tone="neutral" />
                </ul>
              </section>
              <section className="backup-summary-section">
                <h5><SectionIcon sectionKey="categories" /> {t.backupSectionCategories}</h5>
                <ul className="backup-summary-list">
                  <SummaryItem label={t.backupSummaryCategoriesCreated} value={importSummary.categories_created} tone="positive" />
                  <SummaryItem label={t.backupSummaryCategoriesUpdated} value={importSummary.categories_updated} tone="update" />
                </ul>
              </section>
              <section className="backup-summary-section">
                <h5><SectionIcon sectionKey="tags" /> {t.backupSectionTags}</h5>
                <ul className="backup-summary-list">
                  <SummaryItem label={t.backupSummaryTagsCreated} value={importSummary.tags_created} tone="positive" />
                  <SummaryItem label={t.backupSummaryTagsUpdated} value={importSummary.tags_updated} tone="update" />
                </ul>
              </section>
              <section className="backup-summary-section">
                <h5><SectionIcon sectionKey="transactions" /> {t.backupSectionTransactions}</h5>
                <ul className="backup-summary-list">
                  <SummaryItem label={t.backupSummaryTxInserted} value={importSummary.transactions_inserted} tone="positive" />
                  <SummaryItem label={t.backupSummaryTxDuplicates} value={importSummary.transactions_duplicates} tone="neutral" />
                </ul>
              </section>
              <section className="backup-summary-section">
                <h5><SectionIcon sectionKey="rules" /> {t.backupSectionRules}</h5>
                <ul className="backup-summary-list">
                  <SummaryItem label={t.backupSummaryRulesCreated} value={importSummary.rules_created} tone="positive" />
                  <SummaryItem label={t.backupSummaryRulesUpdated} value={importSummary.rules_updated} tone="update" />
                </ul>
              </section>
              <section className="backup-summary-section">
                <h5><SectionIcon sectionKey="investments" /> {t.backupSectionInvestments}</h5>
                <ul className="backup-summary-list">
                  <SummaryItem label={t.backupSummaryInvestmentConnectionsCreated} value={importSummary.investment_connections_created} tone="positive" />
                  <SummaryItem label={t.backupSummaryInvestmentConnectionsUpdated} value={importSummary.investment_connections_updated} tone="update" />
                  <SummaryItem label={t.backupSummaryEsppLotsInserted} value={importSummary.espp_lots_inserted} tone="positive" />
                  <SummaryItem label={t.backupSummaryEsppLotsDuplicates} value={importSummary.espp_lots_duplicates} tone="neutral" />
                  <SummaryItem label={t.backupSummaryPriceHistoryInserted} value={importSummary.price_history_inserted} tone="positive" />
                  <SummaryItem label={t.backupSummaryPriceHistoryDuplicates} value={importSummary.price_history_duplicates} tone="neutral" />
                </ul>
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
