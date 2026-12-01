import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { handleKey, isTyping } from './commands'
import { useApp } from './store'
import './styles.css'

window.addEventListener('keydown', (e) => {
  handleKey(e)
  if (e.key === '\\' && !isTyping(e.target)) useApp.getState().setBefore(true) // hold to see the image before the last change (C6)
})
window.addEventListener('keyup', (e) => { if (e.key === '\\') useApp.getState().setBefore(false) })
window.addEventListener('blur', () => useApp.getState().setBefore(false))
window.addEventListener('beforeunload', () => { void useApp.getState().flush() })

// F2: drag and drop, paste images. Importing always opens a new image, so unsaved work is never replaced (F5).
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', async (e) => {
  e.preventDefault()
  const f = e.dataTransfer?.files?.[0]
  if (!f || !f.type.startsWith('image/')) return
  if (!useApp.getState().project) return useApp.getState().toast({ kind: 'info', text: 'Open or create a project first.' })
  await useApp.getState().importImage({ name: f.name.replace(/\.[^.]+$/, ''), data: await f.arrayBuffer() })
})
window.addEventListener('paste', async (e) => {
  if (isTyping(e.target)) return
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'))
  if (!f || !useApp.getState().project) return
  e.preventDefault()
  await useApp.getState().importImage({ name: 'pasted', data: await f.arrayBuffer() })
})

// W6: a crash or restart loses nothing: autosave is continuous, and the pending save is flushed on close.
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
void useApp.getState().init()
;(window as unknown as { __store: typeof useApp }).__store = useApp
