import { api, errorInfo } from './api'
import { useApp } from './store'
import { useTools } from './tools'
import { selection } from './engine/selection'

export type MenuName = 'File' | 'Edit' | 'View' | 'Image' | 'Help'

export interface Command {
  id: string
  label: string
  menu?: MenuName
  /** Display text, e.g. "Ctrl+Shift+S". */
  shortcut?: string
  /** Matching keys, normalised: ctrl+shift+z. A lone character is a single-key shortcut (off while typing). */
  keys?: string[]
  /** Returns true when enabled, or a string explaining why not (W7). */
  enabled?: () => true | string
  run: () => void | Promise<void>
  separatorBefore?: boolean
}

const S = () => useApp.getState()
const needProject = () => (S().project ? true : 'Open or create a project first.')
const needDoc = () => (S().doc ? true : 'Open or create an image first.')
const hasImage = () => (S().doc?.layers.length ? true : 'Open or generate an image first.')
const hasSelection = () => (selection.isEmpty() ? 'There is no selection.' : true)
const later = (what: string) => () => `${what} is not available yet.`

export function normaliseKey(e: KeyboardEvent): string {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase()
  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('ctrl')
  if (e.shiftKey && !(e.key.length === 1 && !/[a-z]/i.test(e.key) && k !== ' ')) parts.push('shift')
  if (e.altKey) parts.push('alt')
  parts.push(k === ' ' ? 'space' : k)
  return parts.join('+')
}

async function pickProjectFolder() {
  const f = await api.invoke('project:pick', undefined)
  if (f) await S().openProject(f)
}

export const commands: Command[] = [
  { id: 'file.newProject', label: 'New project…', menu: 'File', run: () => S().openDialog('newProject') },
  { id: 'file.openProject', label: 'Open project…', menu: 'File', run: pickProjectFolder },
  { id: 'file.newImage', label: 'New image…', menu: 'File', shortcut: 'Ctrl+N', keys: ['ctrl+n'], enabled: needProject, separatorBefore: true, run: () => S().openDialog('newImage') },
  {
    id: 'file.openImage', label: 'Open image…', menu: 'File', shortcut: 'Ctrl+O', keys: ['ctrl+o'], enabled: needProject,
    run: async () => {
      const path = await api.invoke('doc:pickImage', undefined)
      if (path) await S().importImage({ name: 'image', path })
    }
  },
  { id: 'file.saveVersion', label: 'Save version', menu: 'File', shortcut: 'Ctrl+S', keys: ['ctrl+s'], enabled: needDoc, run: () => S().saveVersion() },
  { id: 'file.export', label: 'Export…', menu: 'File', shortcut: 'Ctrl+Shift+E', keys: ['ctrl+shift+e'], enabled: () => (S().doc?.layers.length ? true : 'There is nothing to export yet.'), run: () => S().openDialog('export') },
  { id: 'file.saveSetup', label: 'Save setup…', menu: 'File', shortcut: 'Ctrl+Shift+S', keys: ['ctrl+shift+s'], separatorBefore: true, enabled: needProject, run: () => { useApp.setState({ saveOnly: null }); S().openDialog('saveSetup') } },
  { id: 'file.loadSetup', label: 'Load setup…', menu: 'File', shortcut: 'Ctrl+Shift+O', keys: ['ctrl+shift+o'], enabled: needProject, run: () => S().openDialog('loadSetup') },
  { id: 'file.backup', label: 'Back up project…', menu: 'File', enabled: needProject, run: async () => {
      const f = await api.invoke('dialog:folder', { title: 'Back up to folder' })
      if (!f) return
      await S().flush()
      try { const r = await api.invoke('project:backup', { folder: f }); S().toast({ kind: 'info', text: `Backed up to ${r.path}` }) } catch (e) { S().toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
    } },
  { id: 'file.exportAll', label: 'Export all images…', menu: 'File', enabled: needProject, run: async () => {
      const f = await api.invoke('dialog:folder', { title: 'Export every image to folder' })
      if (!f) return
      await S().flush()
      try { const r = await api.invoke('project:exportAll', { folder: f }); S().toast({ kind: 'info', text: `Exported ${r.count} image${r.count === 1 ? '' : 's'} to ${r.folder}` }) } catch (e) { S().toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
    } },
  { id: 'file.showInExplorer', label: 'Show project in Explorer', menu: 'File', separatorBefore: true, enabled: needProject, run: () => api.invoke('project:reveal', { folder: S().project!.folder }) },
  { id: 'file.closeProject', label: 'Close project', menu: 'File', enabled: needProject, run: () => S().closeProject() },
  { id: 'file.exit', label: 'Exit', menu: 'File', run: () => api.invoke('app:quit', undefined) },

  { id: 'edit.undo', label: 'Undo', menu: 'Edit', shortcut: 'Ctrl+Z', keys: ['ctrl+z'], enabled: () => (S().undoStack.length ? true : 'Nothing to undo.'), run: () => S().undo() },
  { id: 'edit.redo', label: 'Redo', menu: 'Edit', shortcut: 'Ctrl+Y', keys: ['ctrl+y', 'ctrl+shift+z'], enabled: () => (S().redoStack.length ? true : 'Nothing to redo.'), run: () => S().redo() },
  { id: 'edit.copy', label: 'Copy image', menu: 'Edit', shortcut: 'Ctrl+C', keys: ['ctrl+c'], separatorBefore: true, enabled: () => (S().doc?.layers.length ? true : 'There is no image to copy.'),
    run: () => { const l = S().doc?.layers.at(-1); if (l) return api.invoke('doc:copyImage', { file: l.file }) } },
  { id: 'edit.paste', label: 'Paste image', menu: 'Edit', shortcut: 'Ctrl+V', keys: [], enabled: needProject, run: async () => {
      try {
        const items = await navigator.clipboard.read()
        for (const it of items) {
          const t = it.types.find((x) => x.startsWith('image/'))
          if (t) { const blob = await it.getType(t); await S().importImage({ name: 'pasted', data: await blob.arrayBuffer() }); return }
        }
        S().toast({ kind: 'info', text: 'The clipboard has no image.' })
      } catch { S().toast({ kind: 'info', text: 'Could not read the clipboard.' }) }
    } },
  { id: 'edit.selectAll', label: 'Select all', menu: 'Edit', shortcut: 'Ctrl+A', keys: ['ctrl+a'], separatorBefore: true, enabled: hasImage, run: () => selection.selectAll() },
  { id: 'edit.deselect', label: 'Deselect', menu: 'Edit', shortcut: 'Ctrl+Shift+A', keys: ['ctrl+shift+a', 'ctrl+d'], enabled: hasSelection, run: () => selection.clear() },
  { id: 'edit.invert', label: 'Invert selection', menu: 'Edit', shortcut: 'Ctrl+Shift+I', keys: ['ctrl+shift+i'], enabled: hasImage, run: () => selection.invert() },
  { id: 'edit.grow', label: 'Grow selection', menu: 'Edit', enabled: hasSelection, run: () => selection.grow(useTools.getState().growBy) },
  { id: 'edit.shrink', label: 'Shrink selection', menu: 'Edit', enabled: hasSelection, run: () => selection.grow(-useTools.getState().growBy) },
  { id: 'edit.clearSelection', label: 'Clear selection', menu: 'Edit', enabled: hasSelection, run: () => selection.clear() },

  { id: 'view.zoomIn', label: 'Zoom in', menu: 'View', shortcut: '+', keys: ['='], enabled: needDoc, run: () => S().setZoom(S().zoom * 1.25) },
  { id: 'view.zoomOut', label: 'Zoom out', menu: 'View', shortcut: '−', keys: ['-'], enabled: needDoc, run: () => S().setZoom(S().zoom / 1.25) },
  { id: 'view.zoom100', label: 'Zoom to 100%', menu: 'View', shortcut: '1', keys: ['1'], enabled: needDoc, run: () => S().setZoom(1) },
  { id: 'view.fit', label: 'Fit to window', menu: 'View', shortcut: '2 or Ctrl+0', keys: ['2', 'ctrl+0'], enabled: needDoc, run: () => S().fitView() },
  { id: 'view.hidePanels', label: 'Hide or show panels', menu: 'View', shortcut: 'Tab', keys: ['tab'], separatorBefore: true, run: () => useApp.setState((s) => ({ panelsHidden: !s.panelsHidden })) },
  { id: 'view.resetLayout', label: 'Reset layout', menu: 'View', run: () => S().patchAppState({ panels: { layers: 180, right: 320, tools: 108, history: 96 }, collapsed: {} }) },
  { id: 'view.images', label: 'Project images', menu: 'View', enabled: needProject, run: () => S().setView('images') },
  { id: 'view.shortcuts', label: 'Keyboard shortcuts', menu: 'View', shortcut: 'F1', keys: ['f1'], run: () => S().openDialog('shortcuts') },

  { id: 'image.canvasSize', label: 'Canvas size…', menu: 'Image', enabled: needDoc, run: () => S().openDialog('canvasSize') },
  { id: 'image.flatten', label: 'Flatten layers', menu: 'Image', enabled: () => ((S().doc?.layers.length ?? 0) > 1 ? true : 'There is only one layer.'), run: () => S().flatten() },
  { id: 'image.compare', label: 'Compare versions…', menu: 'Image', enabled: needDoc, run: () => S().setCompare({ open: true, a: 'original', b: 'current' }) },

  { id: 'help.shortcuts', label: 'Keyboard shortcuts', menu: 'Help', shortcut: 'F1', run: () => S().openDialog('shortcuts') },
  { id: 'help.updates', label: 'Check for updates…', menu: 'Help', run: () => S().checkForUpdates() },
  { id: 'help.about', label: 'About Lucent', menu: 'Help', run: () => S().openDialog('about') },

  { id: 'gen.run', label: 'Generate', shortcut: 'Ctrl+Enter', keys: ['ctrl+enter'], enabled: needDoc, run: () => S().run() },
  { id: 'result.accept', label: 'Accept result', shortcut: 'Enter', keys: ['enter'], enabled: () => (S().result ? true : 'No result to accept.'), run: () => S().accept() },
  { id: 'result.discard', label: 'Close result preview', shortcut: 'Esc', keys: ['escape'], enabled: () => (S().result ? true : 'No result is open.'), run: () => S().discard() },
  { id: 'result.prev', label: 'Previous result', shortcut: 'Left', keys: ['arrowleft'], enabled: () => (S().result ? true : 'No result is open.'), run: () => S().stepResult(-1) },
  { id: 'result.next', label: 'Next result', shortcut: 'Right', keys: ['arrowright'], enabled: () => (S().result ? true : 'No result is open.'), run: () => S().stepResult(1) },

  { id: 'tool.brush', label: 'Brush', shortcut: 'B', keys: ['b'], run: () => useTools.getState().setTool('brush') },
  { id: 'tool.eraser', label: 'Eraser', shortcut: 'E', keys: ['e'], run: () => useTools.getState().setTool('eraser') },
  { id: 'tool.move', label: 'Move', shortcut: 'V', keys: ['v'], run: () => useTools.getState().setTool('move') },
  { id: 'tool.rect', label: 'Rectangle select', shortcut: 'R', keys: ['r'], run: () => useTools.getState().setTool('rect') },
  { id: 'tool.lasso', label: 'Lasso select', shortcut: 'L', keys: ['l'], run: () => useTools.getState().setTool('lasso') },
  { id: 'tool.restore', label: 'Restore brush', run: () => useTools.getState().setTool('restore') },
  { id: 'tool.fill', label: 'Fill select', shortcut: 'F', keys: ['f'], run: () => useTools.getState().setTool('fill') },
  { id: 'tool.sizeDown', label: 'Smaller brush', shortcut: '[', keys: ['['], run: () => useTools.getState().setBrushSize(useTools.getState().brushSize * 0.9 - 1) },
  { id: 'tool.sizeUp', label: 'Larger brush', shortcut: ']', keys: [']'], run: () => useTools.getState().setBrushSize(useTools.getState().brushSize * 1.1 + 1) }
]

export function keysFor(c: Command): string[] {
  return S().appState?.shortcuts?.[c.id] ?? c.keys ?? []
}

export function formatKey(k: string): string {
  return k.split('+').map((p) => (p === 'ctrl' ? 'Ctrl' : p === 'shift' ? 'Shift' : p === 'alt' ? 'Alt' : p.length === 1 ? p.toUpperCase() : p === 'arrowleft' ? 'Left' : p === 'arrowright' ? 'Right' : p === 'escape' ? 'Esc' : p[0].toUpperCase() + p.slice(1))).join('+')
}

/** Shortcut text to show: the user's override if any, else the built-in label. */
export function shortcutLabel(c: Command): string {
  const o = S().appState?.shortcuts?.[c.id]
  return o ? (o.length ? o.map(formatKey).join(' or ') : '') : (c.shortcut ?? '')
}

export const byId = (id: string) => commands.find((c) => c.id === id)!

export function isEnabled(c: Command): true | string {
  return c.enabled ? c.enabled() : true
}

export function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  if (!el || !el.tagName) return false
  return el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type) ||
    el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
}

/** Global key handler. Single-key shortcuts are ignored while typing (T1). */
export function handleKey(e: KeyboardEvent) {
  const key = normaliseKey(e)
  const typing = isTyping(e.target)
  const withMod = key.includes('ctrl') || key.includes('alt')
  if (typing && !withMod && key !== 'escape') return
  if (typing && key === 'ctrl+enter') { /* allowed: generate from a prompt field */ }
  else if (typing && ['ctrl+z', 'ctrl+y', 'ctrl+shift+z', 'ctrl+a', 'ctrl+c', 'ctrl+v', 'ctrl+x'].includes(key)) return // native text editing (T2)
  // Enter on a focused button or dialog must not also accept a result.
  if (key === 'enter' && (document.activeElement?.tagName === 'BUTTON' || document.querySelector('.modalbg'))) return
  if (document.querySelector('.modalbg') && key !== 'escape' && !key.startsWith('ctrl')) return
  if (key === 'escape' && document.querySelector('.modalbg')) return
  for (const c of commands) {
    if (!keysFor(c).includes(key)) continue
    if (key === 'tab' && typing) return
    if (key === 'tab' && document.activeElement && document.activeElement !== document.body && !document.activeElement.closest('.stagewrap')) return
    const en = isEnabled(c)
    e.preventDefault()
    if (en === true) void c.run()
    return
  }
}
