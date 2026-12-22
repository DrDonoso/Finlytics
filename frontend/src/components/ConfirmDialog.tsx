import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useT } from '../i18n'
import Modal from './Modal'

interface Props {
  title: string
  action: string
  children: ReactNode
  pending: boolean
  error?: string | null
  destructive?: boolean
  confirmDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export default function ConfirmDialog({ title, action, children, pending, error, destructive, confirmDisabled, onConfirm, onCancel }: Props) {
  const { t } = useT()
  const id = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => { cancel.current?.focus() }, [])

  return (
    <Modal onDismiss={onCancel} disabled={pending} labelledBy={id} className="confirm-dialog">
      <div className="modal-header"><h2 className="modal-title" id={id}>{title}</h2></div>
      <div className="modal-body">
        {children}
        {error && <p role="alert" className="import-error">{error}</p>}
      </div>
      <div className="modal-footer">
        <button type="button" className="btn-secondary" ref={cancel} disabled={pending} onClick={onCancel}>
          {t.modalBtnCancel}
        </button>
        <button type="button" className={destructive ? 'btn-danger' : 'btn-primary'} disabled={pending || confirmDisabled} onClick={onConfirm}>
          {pending ? t.loading : action}
        </button>
      </div>
    </Modal>
  )
}
