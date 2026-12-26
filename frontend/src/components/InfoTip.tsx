import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { IconInfo } from './icons'

interface Props {
  text: string
  children?: ReactNode
  label?: string
  hover?: boolean
}

export default function InfoTip({ text, children, label, hover = false }: Props) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const tip = useRef<HTMLSpanElement>(null)
  const touch = useRef(false)
  const hideTimer = useRef<number | undefined>(undefined)
  const [position, setPosition] = useState<CSSProperties>()

  function cancelHide() {
    window.clearTimeout(hideTimer.current)
  }

  useEffect(() => cancelHide, [])

  function place(target: HTMLButtonElement) {
    cancelHide()
    const anchor = target.getBoundingClientRect()
    const left = Math.max(12, Math.min(anchor.left - (hover ? 60 : 115), window.innerWidth - 292))
    if (hover) {
      setPosition(anchor.top >= 165
        ? { left, bottom: window.innerHeight - anchor.top }
        : { left, top: anchor.bottom })
    } else {
      setPosition({
        left,
        top: anchor.bottom + 165 > window.innerHeight ? Math.max(12, anchor.top - 165) : anchor.bottom + 4,
      })
    }
  }

  function reveal(target: HTMLButtonElement) {
    place(target)
    tip.current?.showPopover?.()
  }

  function leave(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'touch' || button.current?.matches(':focus-visible')) return
    // A diagonal move from the round badge can briefly leave both hit areas.
    cancelHide()
    hideTimer.current = window.setTimeout(() => tip.current?.hidePopover?.(), 150)
  }

  return (
    <>
      <button ref={button} type="button" className="info-tip" aria-label={label ?? text}
        aria-describedby={hover ? id : undefined} popoverTarget={id}
        onPointerEnter={hover ? event => {
          touch.current = event.pointerType === 'touch'
          if (!touch.current) reveal(event.currentTarget)
        } : undefined}
        onPointerLeave={hover ? leave : undefined}
        onFocus={event => {
          if (hover && event.currentTarget.matches(':focus-visible')) reveal(event.currentTarget)
        }}
        onClick={event => {
          if (hover && !touch.current && event.detail > 0) event.preventDefault()
          else place(event.currentTarget)
        }}
        onBlur={() => tip.current?.hidePopover?.()}>
        {children ?? <IconInfo size={16} />}
      </button>
      <span className="info-tip-text" popover="auto" ref={tip} id={id} style={position}
        role={hover ? 'tooltip' : undefined}
        onPointerEnter={hover ? cancelHide : undefined}
        onPointerLeave={hover ? leave : undefined}>{text}</span>
    </>
  )
}
