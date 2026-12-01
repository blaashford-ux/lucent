import { useEffect, useRef, useState } from 'react'
import { commands, isEnabled, shortcutLabel, type MenuName } from '../commands'
import { useShallow } from 'zustand/react/shallow'
import { useApp } from '../store'

const MENUS: MenuName[] = ['File', 'Edit', 'View', 'Image', 'Help']

export function MenuBar() {
  const [open, setOpen] = useState<MenuName | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useApp(useShallow((s) => [s.undoStack.length, s.redoStack.length, s.doc, s.project, s.result, s.appState?.shortcuts])) // re-evaluate enabled state
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(null) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null) }
    window.addEventListener('mousedown', away)
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc) }
  }, [])
  return (
    <div ref={ref} className="row" role="menubar" style={{ position: 'relative' }}>
      {MENUS.map((m) => (
        <div key={m} style={{ position: 'relative' }}>
          <button
            type="button" className="m" role="menuitem" aria-haspopup="menu" aria-expanded={open === m}
            onClick={() => setOpen(open === m ? null : m)}
            onMouseEnter={() => open && setOpen(m)}
            onKeyDown={(e) => { if (e.key === 'ArrowDown') setOpen(m) }}
          >
            {m}
          </button>
          {open === m && (
            <div className="menu" role="menu" aria-label={m} style={{ left: 0 }}>
              {commands.filter((c) => c.menu === m).map((c) => {
                const en = isEnabled(c)
                return (
                  <div key={c.id}>
                    {c.separatorBefore && <hr />}
                    <button
                      type="button" role="menuitem" data-cmd={c.id} disabled={en !== true}
                      title={en === true ? undefined : en}
                      onClick={() => { setOpen(null); void c.run() }}
                    >
                      <span>{c.label}</span>
                      <span className="sc">{shortcutLabel(c)}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
