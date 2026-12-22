import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAccounts, useCategories, useTags } from '../api/queries'
import { errorMessage } from '../api/errors'
import { useToast } from '../contexts/ToastContext'
import { IS_DEMO } from '../demo/config'
import { useT } from '../i18n'
import { IconUpload } from './icons'
import ImportModal, { ImportSteps } from './ImportModal'
import Modal from './Modal'
import QueryFailure from './QueryFailure'

function StatementImport({ onClose }: { onClose: () => void }) {
  const { t } = useT()
  const client = useQueryClient()
  const showToast = useToast()
  const accounts = useAccounts()
  const categories = useCategories()
  const tags = useTags()
  const input = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const failed = [accounts, categories, tags].find(query => query.isError)

  if (files.length > 0) {
    return (
      <ImportModal
        accounts={accounts.data ?? []} categories={categories.data ?? []} allTags={tags.data ?? []}
        initialFiles={files} onClose={onClose}
        onSuccess={result => {
          onClose()
          showToast(t.toastSuccess(result.num_inserted, result.num_duplicates))
          void client.invalidateQueries()
        }}
      />
    )
  }

  return (
    <Modal onDismiss={onClose} labelledBy="import-files-title" className="confirm-dialog">
      <div className="modal-header"><h2 className="modal-title" id="import-files-title">{t.stmtsImportBtn}</h2></div>
      <div className="modal-body">
        <ImportSteps current={0} />
        <p>{t.importFileHelp}</p>
        {failed && <QueryFailure message={errorMessage(failed.error, t)} retry={failed.refetch} />}
        <input ref={input} type="file" accept=".pdf,application/pdf" multiple hidden
          onChange={event => {
            const selected = Array.from(event.target.files ?? [])
            if (selected.length) setFiles(selected)
          }} />
      </div>
      <div className="modal-footer">
        <button type="button" className="btn-secondary" onClick={onClose}>{t.modalBtnCancel}</button>
        <button type="button" className="btn-primary" disabled={!accounts.isSuccess || !categories.isSuccess || !tags.isSuccess}
          onClick={() => input.current?.click()}>{t.importChooseFiles}</button>
      </div>
    </Modal>
  )
}

export default function ImportLauncher({ label }: { label?: string }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  if (IS_DEMO) return null
  return (
    <>
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
        <IconUpload size={17} />{label ?? t.stmtsImportBtn}
      </button>
      {open && <StatementImport onClose={() => setOpen(false)} />}
    </>
  )
}
