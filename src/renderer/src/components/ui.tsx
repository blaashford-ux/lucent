import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../store'

/** A button that explains why it is disabled (W7) and shows name + shortcut (W4). */
export function Btn(p: {
  children: ReactNode
  onClick?: () => void
  title?: string
  shortcut?: string
  disabledReason?: string
  className?: string
  on?: boolean
  small?: boolean
  id?: string
  ariaLabel?: string
  style?: React.CSSProperties
}) {
  const tip = p.disabledReason ?? [p.title, p.shortcut && `(${p.shortcut})`].filter(Boolean).join(' ')
  return (
    <span title={tip || undefined} style={{ display: 'inline-flex', ...(p.style?.flex ? { flex: p.style.flex } : {}) }} data-disabled-reason={p.disabledReason}>
      <button
        id={p.id}
        type="button"
        aria-label={p.ariaLabel}
        className={[p.className, p.on ? 'on' : '', p.small ? 'small' : ''].filter(Boolean).join(' ')}
        disabled={!!p.disabledReason}
        onClick={p.onClick}
        style={{ width: '100%', ...p.style }}
      >
        {p.children}
      </button>
    </span>
  )
}

export function useNow(ms = 500) {
  const [n, setN] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setN(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return n
}

/** Number field: typing, arrows and wheel when focused; invalid values say why and show the nearest valid one (T4). */
export function NumberField(p: {
  value: number
  min: number
  max: number
  step?: number
  onCommit: (n: number) => void
  label: string
  id?: string
  suffix?: string
}) {
  const [text, setText] = useState(String(p.value))
  const [msg, setMsg] = useState('')
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(String(p.value))
  }, [p.value])
  const commit = (raw: string) => {
    const n = Number(raw)
    if (raw.trim() === '' || Number.isNaN(n)) {
      setMsg(`Enter a number from ${p.min} to ${p.max}. Using ${p.value}.`)
      setText(String(p.value))
      return
    }
    const clamped = Math.min(p.max, Math.max(p.min, Math.round(n)))
    setMsg(clamped !== n ? `${n} is outside ${p.min} to ${p.max}. Using ${clamped}.` : '')
    setText(String(clamped))
    p.onCommit(clamped)
  }
  return (
    <span className="col" style={{ gap: 2 }}>
      <span className="row">
        <input
          id={p.id}
          aria-label={p.label}
          type="text"
          inputMode="numeric"
          style={{ width: 84 }}
          value={text}
          onFocus={() => (focused.current = true)}
          onBlur={() => { focused.current = false; commit(text) }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.stopPropagation(); commit(text) }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              const d = (e.key === 'ArrowUp' ? 1 : -1) * (p.step ?? 1) * (e.shiftKey ? 10 : 1)
              commit(String((Number(text) || p.value) + d))
            }
          }}
          onWheel={(e) => {
            if (document.activeElement !== e.currentTarget) return
            commit(String((Number(text) || p.value) + (e.deltaY < 0 ? 1 : -1) * (p.step ?? 1)))
          }}
        />
        {p.suffix && <span className="muted">{p.suffix}</span>}
      </span>
      {msg && <span className="err" role="alert">{msg}</span>}
    </span>
  )
}

export function Modal(p: { title: string; children: ReactNode; onClose: () => void; actions?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    el?.querySelector<HTMLElement>('[data-autofocus], input, textarea, button')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); p.onClose() }
      if (e.key === 'Tab' && el) { // keep focus inside the dialog
        const f = [...el.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, select, [tabindex="0"]')]
        if (!f.length) return
        const first = f[0], last = f[f.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  return (
    <div className="modalbg" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={p.title} ref={ref} style={p.wide ? { minWidth: 640 } : undefined}>
        <h2>{p.title}</h2>
        {p.children}
        {p.actions && <div className="actions">{p.actions}</div>}
      </div>
    </div>
  )
}

export function Empty(p: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{p.title}</h3>
      <div>{p.children}</div>
      {p.action && <div style={{ marginTop: 12 }}>{p.action}</div>}
    </div>
  )
}

export function Splitter(p: { panel: string; min: number; max: number; side?: 'left' }) {
  const [drag, setDrag] = useState(false)
  const patch = useApp((s) => s.patchAppState)
  const down = (e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const start = useApp.getState().appState?.panels[p.panel] ?? 300
    setDrag(true)
    const move = (ev: PointerEvent) => {
      const w = Math.min(p.max, Math.max(p.min, start - (ev.clientX - startX)))
      useApp.setState((s) => ({ appState: s.appState ? { ...s.appState, panels: { ...s.appState.panels, [p.panel]: w } } : s.appState }))
    }
    const up = () => {
      setDrag(false)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      patch({ panels: useApp.getState().appState!.panels })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return <div className={`splitter left${drag ? ' drag' : ''}`} onPointerDown={down} role="separator" aria-orientation="vertical" aria-label={`Resize ${p.panel} panel`} title="Drag to resize" />
}


/** Panels collapse to a narrow bar (W3). The state is remembered with the window layout. */
export function useCollapsed(panel: string): [boolean, (v: boolean) => void] {
  const collapsed = useApp((s) => !!s.appState?.collapsed?.[panel])
  const patch = useApp((s) => s.patchAppState)
  return [collapsed, (v) => patch({ collapsed: { ...(useApp.getState().appState?.collapsed ?? {}), [panel]: v } })]
}

export function CollapsedBar(p: { panel: string; label: string; side: 'left' | 'right' }) {
  const [, set] = useCollapsed(p.panel)
  return (
    <div className="panel collapsed" style={{ width: 30, padding: '8px 3px', alignItems: 'center', borderLeft: p.side === 'right' ? '1px solid var(--border)' : undefined, borderRight: p.side === 'left' ? '1px solid var(--border)' : undefined }} data-testid={`collapsed-${p.panel}`}>
      <button type="button" aria-label={`Expand ${p.label} panel`} title={`Expand ${p.label} panel`} onClick={() => set(false)} style={{ padding: '4px 6px' }}>{p.side === 'right' ? '«' : '»'}</button>
      <span className="lab" style={{ writingMode: 'vertical-rl', marginTop: 8 }}>{p.label}</span>
    </div>
  )
}

export function CollapseButton(p: { panel: string; label: string; side: 'left' | 'right' }) {
  const [, set] = useCollapsed(p.panel)
  return (
    <button type="button" aria-label={`Collapse ${p.label} panel`} title={`Collapse ${p.label} panel`} onClick={() => set(true)} style={{ position: 'absolute', top: 4, [p.side === 'right' ? 'right' : 'left']: 4, padding: '0 6px', zIndex: 6, background: 'transparent', border: 0, color: 'var(--muted)' }}>{p.side === 'right' ? '»' : '«'}</button>
  )
}
