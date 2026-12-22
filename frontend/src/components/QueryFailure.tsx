import { useT } from '../i18n'
import { IconAlert } from './icons'

export default function QueryFailure({ message, retry }: { message: string; retry: () => void }) {
  const { t } = useT()
  return (
    <div role="alert" className="state-box error">
      <IconAlert size={18} />
      <span>{message}</span>
      <button type="button" className="btn-secondary" onClick={retry}>{t.wizardRetry}</button>
    </div>
  )
}
