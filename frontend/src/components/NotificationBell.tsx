import { useState, useEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router'
import type { NotificationOut } from '../api/types'
import { useNotifications } from '../contexts/NotificationsContext'
import { categoryLabel, formatDate, useT } from '../i18n'
import type { Dict, Lang } from '../i18n'
import PriceChange from './PriceChange'
import { IconAlert, IconInfo, IconClose, IconBell, IconChevronRight } from './icons'

// ─── Relative-time helper ─────────────────────────────────────────────────────

function relativeTime(isoStr: string, t: Dict): string {
  try {
    const diffMs = Date.now() - new Date(isoStr).getTime()
    const diffMin = Math.floor(diffMs / 60_000)
    if (diffMin < 1) return t.notifTimeJustNow
    if (diffMin < 60) return t.notifTimeMinutes(diffMin)
    const diffHours = Math.floor(diffMs / 3_600_000)
    if (diffHours < 24) return t.notifTimeHours(diffHours)
    const diffDays = Math.floor(diffMs / 86_400_000)
    if (diffDays < 7) return t.notifTimeDays(diffDays)
    return t.notifTimeWeeks(Math.floor(diffDays / 7))
  } catch {
    return ''
  }
}

// ─── Body resolver ────────────────────────────────────────────────────────────

function resolveBody(notif: NotificationOut, t: Dict, lang: Lang): ReactNode {
  if (!notif.body_key) return null
  const a = notif.body_args ?? {}
  switch (notif.body_key) {
    case 'notif.statement_missing':
      return t.notifBodyStatementMissing({
        month: String(a.month ?? ''),
        account: String(a.account ?? ''),
      })
    case 'notif.espp_overdue':
      return t.notifBodyEsppOverdue({ period: String(a.period ?? '') })
    case 'notif.modelo720_exceeds':
      return t.notifBodyModelo720Exceeds
    case 'notif.modelo720_below':
      return t.notifBodyModelo720Below
    case 'notif.renewal':
      return t.bills.renewalDue(String(a.name ?? ''), formatDate(String(a.due ?? ''), lang))
    case 'notif.pending_transfers':
      return typeof a.count === 'number' ? t.transfers.newPairs(a.count) : null
    case 'notif.budget':
      return typeof a.category === 'string'
        ? categoryLabel(a.category, lang, typeof a.name_es === 'string' ? { [a.category]: a.name_es } : undefined)
        : null
    case 'notif.price_increase': {
      const { previous, current, annual_delta, currency } = a
      if (typeof previous !== 'number' || typeof current !== 'number'
        || typeof annual_delta !== 'number' || typeof currency !== 'string') return null
      return <>{String(a.name ?? '')} <PriceChange change={{ previous, current, annual_delta }} currency={currency} /></>
    }
    default:
      return null
  }
}

// ─── Title resolver ───────────────────────────────────────────────────────────

function resolveTitle(notif: NotificationOut, t: Dict): string {
  const a = notif.title_args
  switch (notif.title_key) {
    case 'notif.statement_missing':
      return t.notifTitleStatementMissing({
        month: a.month ?? '',
        account: a.account ?? '',
      })
    case 'notif.espp_overdue':
      return t.notifTitleEsppOverdue({ period: a.period ?? '' })
    case 'notif.modelo720_exceeds':
      return t.notifTitleModelo720Exceeds({ year: a.year ?? '' })
    case 'notif.modelo720_below':
      return t.notifTitleModelo720Below({ year: a.year ?? '' })
    case 'notif.renewal':
      return t.bills.renewal
    case 'notif.pending_transfers':
      return t.notifTypes.transfers.label
    case 'notif.price_increase':
      return t.bills.priceIncrease
    case 'notif.budget_80':
      return t.budgets.nearTitle
    case 'notif.budget_100':
      return t.budgets.reachedTitle
    default:
      return notif.title_key.split('.').pop() ?? notif.title_key
  }
}

// ─── Notification Item ────────────────────────────────────────────────────────

interface NotifItemProps {
  notif: NotificationOut
  onDismiss: (id: number) => void
  onAction: (id: number, link: string) => void
  onMarkRead: (id: number) => void
}

function NotifItem({ notif, onDismiss, onAction, onMarkRead }: NotifItemProps) {
  const { t, lang } = useT()
  const isUnread = !notif.read_at
  const isWarning = notif.severity === 'warning'
  const body = resolveBody(notif, t, lang)

  return (
    <div
      className={[
        'notif-item',
        isWarning ? 'notif-item--warning' : 'notif-item--info',
        isUnread ? 'notif-item--unread' : '',
      ].filter(Boolean).join(' ')}
    >
      {isUnread && (
        <button
          type="button"
          className="notif-item__dot"
          aria-label={t.notifMarkRead}
          onClick={() => onMarkRead(notif.id)}
        />
      )}
      <span className="notif-item__icon" aria-hidden="true">
        {isWarning ? <IconAlert size={16} /> : <IconInfo size={16} />}
      </span>
      <div className="notif-item__body">
        <div className={`notif-item__title ${isUnread ? 'notif-item__title--unread' : 'notif-item__title--read'}`}>
          {resolveTitle(notif, t)}
        </div>
        {body && (
          <div className="notif-item__body-text">{body}</div>
        )}
        <div className="notif-item__time">{relativeTime(notif.created_at, t)}</div>
        {notif.action_link && (
          <button
            type="button"
            className="notif-item__action"
            onClick={() => onAction(notif.id, notif.action_link!)}
          >
            {t.notifActionView} <IconChevronRight size={13} />
          </button>
        )}
      </div>
      <button
        type="button"
        className="notif-item__dismiss"
        aria-label={t.notifDismiss}
        onClick={() => onDismiss(notif.id)}
        title={t.notifDismiss}
      >
        <IconClose size={14} />
      </button>
    </div>
  )
}

// ─── Main Bell Component ──────────────────────────────────────────────────────

export default function NotificationBell() {
  const { t } = useT()
  const { notifications, unreadCount, markRead, markAllRead, dismiss } = useNotifications()
  const navigate = useNavigate()

  const [open, setOpen] = useState(false)
  const [panelPos, setPanelPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 })
  const bellRef = useRef<HTMLButtonElement>(null)

  // Close on Escape
  useEffect(() => {
    if (!open) return
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open])

  function handleBellClick() {
    if (open) { setOpen(false); return }
    if (bellRef.current) {
      const r = bellRef.current.getBoundingClientRect()
      setPanelPos({ top: r.bottom + 8, right: window.innerWidth - r.right })
    }
    setOpen(true)
  }

  async function handleMarkRead(id: number) {
    await markRead(id)
  }

  async function handleDismiss(id: number) {
    await dismiss(id)
  }

  async function handleAction(id: number, link: string) {
    await markRead(id)
    setOpen(false)
    navigate(link)
  }

  async function handleMarkAllRead() {
    await markAllRead()
  }

  const badgeLabel = unreadCount > 9 ? '9+' : String(unreadCount)

  const panelStyle: CSSProperties = {
    top: panelPos.top,
    right: panelPos.right,
  }

  return (
    <>
      <button
        ref={bellRef}
        type="button"
        className="notif-bell-btn"
        aria-label={t.notifPanelTitle}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={handleBellClick}
      >
        <IconBell size={20} />
        {unreadCount > 0 && (
          <span className="notif-badge" aria-hidden="true">{badgeLabel}</span>
        )}
      </button>

      {open && createPortal(
        <>
          <div
            className="notif-backdrop"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            className="notif-panel"
            style={panelStyle}
            role="dialog"
            aria-label={t.notifPanelTitle}
          >
            <div className="notif-panel__header">
              <span className="notif-panel__title">{t.notifPanelTitle}</span>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="notif-panel__mark-all"
                  onClick={handleMarkAllRead}
                >
                  {t.notifMarkAllRead}
                </button>
              )}
            </div>

            <div className="notif-panel__list">
              {notifications.length === 0 ? (
                <div className="notif-empty">
                  <IconBell size={28} className="notif-empty__icon" />
                  <span>{t.notifEmpty}</span>
                </div>
              ) : (
                notifications.map(n => (
                  <NotifItem
                    key={n.id}
                    notif={n}
                    onDismiss={handleDismiss}
                    onAction={handleAction}
                    onMarkRead={handleMarkRead}
                  />
                ))
              )}
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  )
}
