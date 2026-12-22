import { useId, useRef, useState, type ReactNode } from 'react'
import { IconInfo } from './icons'

export default function InfoTip({ text, children, label }: { text: string; children?: ReactNode; label?: string }) {
  const id = useId()
  const tip = useRef<HTMLSpanElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  return (
    <>
      <button type="button" className="info-tip" aria-label={label ?? text} popoverTarget={id}
        onClick={event => {
          const anchor = event.currentTarget.getBoundingClientRect()
          setPosition({
            left: Math.max(12, Math.min(anchor.left - 115, window.innerWidth - 292)),
            top: anchor.bottom + 165 > window.innerHeight ? Math.max(12, anchor.top - 165) : anchor.bottom + 4,
          })
        }}
        onBlur={() => tip.current?.hidePopover?.()}>
        {children ?? <IconInfo size={16} />}
      </button>
      <span className="info-tip-text" popover="auto" ref={tip} id={id} style={position}>{text}</span>
    </>
  )
}
