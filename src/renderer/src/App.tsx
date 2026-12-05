import { useEffect } from 'react'
import { byId, isEnabled } from './commands'
import { MenuBar } from './components/MenuBar'
import { Dialogs } from './components/Dialogs'
import { Btn } from './components/ui'
import { ImageSwitcher } from './components/ImageSwitcher'
import { Costs } from './views/Costs'
import { useShallow } from 'zustand/react/shallow'
import { useApp, type View } from './store'
import { Editor } from './views/Editor'
import { Placeholder } from './views/Placeholders'
import { Settings } from './views/Settings'
import { History } from './views/History'
import { Setups } from './views/Setups'
import { Library } from './views/Library'
import { Scenes } from './views/Scenes'
import { Welcome } from './views/Welcome'
import { Images } from './views/Images'
import { UpdateBar } from './components/UpdateBar'
import { JobsBar } from './components/JobsBar'
import { InUseElsewhere } from './components/InUseElsewhere'

const NAV: { id: View; label: string }[] = [
  { id: 'editor', label: 'Editor' },
  { id: 'images', label: 'Images' },
  { id: 'library', label: 'Library' },
  { id: 'scenes', label: 'Scenes' },
  { id: 'setups', label: 'Setups' },
  { id: 'history', label: 'History' },
  { id: 'costs', label: 'Costs' }
]

export function windowTitle(project?: string, image?: string, dirty?: boolean, busy?: boolean) {
  if (!project) return 'Lucent'
  const parts = [project, image].filter(Boolean).join(' / ')
  return `${parts}${dirty ? ' (unsaved version)' : ''}${busy ? ' · working…' : ''} - Lucent`
}

export function App() {
  const { ready, project, doc, view, setView, dirtySinceVersion, jobs, panelsHidden } = useApp()
  const busy = Object.values(jobs).some((j) => j.status === 'running' || j.status === 'queued')
  const title = windowTitle(project?.name, doc?.name, dirtySinceVersion, busy)
  useEffect(() => { document.title = title }, [title])
  const overlay = useApp((s) => s.appState?.overlayColor)
  useEffect(() => { if (overlay) document.documentElement.style.setProperty('--overlay', overlay) }, [overlay])
  useApp(useShallow((s) => [s.undoStack.length, s.redoStack.length, s.doc, s.project, s.result])) // re-evaluate enabled state
  if (!ready) return <div id="app" />
  const undo = byId('edit.undo'), redo = byId('edit.redo'), exp = byId('file.export')
  return (
    <div id="app" className={panelsHidden ? 'hidden-panels' : ''}>
      <div className="topbar">
        <MenuBar />
        <Btn title="Undo" shortcut="Ctrl+Z" disabledReason={isEnabled(undo) === true ? undefined : String(isEnabled(undo))} onClick={() => void undo.run()} style={{ marginLeft: 16 }}>Undo</Btn>
        <Btn title="Redo" shortcut="Ctrl+Y" disabledReason={isEnabled(redo) === true ? undefined : String(isEnabled(redo))} onClick={() => void redo.run()}>Redo</Btn>
        {project && <span style={{ marginLeft: 16 }}><ImageSwitcher /></span>}
        <span className="title" data-testid="title">{project ? `${[project.name, doc?.name].filter(Boolean).join(' / ')}${dirtySinceVersion ? ' (unsaved version)' : ''}${busy ? ' · working…' : ''}` : 'Lucent'}</span>
        {project && <Btn title="Upload an image to edit it" shortcut="Ctrl+O" onClick={() => { setView('editor'); void byId('file.openImage').run() }}>Upload image</Btn>}
        <Btn title="Export" shortcut="Ctrl+Shift+E" disabledReason={isEnabled(exp) === true ? undefined : String(isEnabled(exp))} onClick={() => void exp.run()}>Export</Btn>
      </div>
      <UpdateBar />
      {!project ? (
        <div className="body" style={{ overflow: 'auto' }}><Welcome /></div>
      ) : (
        <div className="body">
          <nav className="nav" aria-label="Views">
            {NAV.map((n) => <Btn key={n.id} on={view === n.id} onClick={() => setView(n.id)}>{n.label}</Btn>)}
            <Btn on={view === 'settings'} onClick={() => setView('settings')} style={{ marginTop: 'auto' }}>Settings</Btn>
          </nav>
          {view === 'editor' ? <Editor /> : view === 'images' ? <Images /> : view === 'settings' ? <Settings /> : view === 'history' ? <History /> : view === 'costs' ? <Costs /> : view === 'setups' ? <Setups /> : view === 'library' ? <Library /> : view === 'scenes' ? <Scenes /> : <Placeholder view={view} />}
        </div>
      )}
      <Dialogs />
      <JobsBar />
      <InUseElsewhere />
    </div>
  )
}
