import { useState } from 'react'
import { api } from '../api'
import { Btn, Modal } from '../components/ui'
import { timeAgo } from '../components/format'
import { useApp } from '../store'
import type { RecentProject } from '@core/types'

export function Welcome() {
  const { recent, openDialog, openProject } = useApp()
  const [renaming, setRenaming] = useState<RecentProject | null>(null)
  const [name, setName] = useState('')
  const refresh = async (p: Promise<RecentProject[]>) => useApp.setState({ recent: await p })
  return (
    <div className="welcome" data-testid="welcome">
      <h1>Lucent</h1>
      <div className="muted">Inpaint, outpaint and edit with GPT-Image. Start a project or open a recent one.</div>
      <div className="row">
        <Btn className="primary" onClick={() => openDialog('newProject')} style={{ padding: 11 }}>New project</Btn>
        <Btn onClick={async () => { const f = await api.invoke('project:pick', undefined); if (f) await openProject(f) }} style={{ padding: 11 }}>Open project…</Btn>
      </div>
      <div className="lab">Recent projects</div>
      {recent.length === 0 && <div className="muted">No recent projects. Create one to get started.</div>}
      {recent.map((r) => (
        <div className="box recent" key={r.folder}>
          <button type="button" className="m name" style={{ textAlign: 'left' }} onClick={() => void openProject(r.folder)} title={r.folder}>
            <strong>{r.name}</strong> <span className="muted">· {timeAgo(r.openedAt)}</span>
          </button>
          <Btn small onClick={() => { setRenaming(r); setName(r.name) }}>Rename</Btn>
          <Btn small onClick={() => void refresh(api.invoke('project:duplicate', { folder: r.folder }))}>Duplicate</Btn>
          <Btn small onClick={() => void api.invoke('project:reveal', { folder: r.folder })}>Show in Explorer</Btn>
          <Btn small className="danger" onClick={async () => {
            if (await useApp.getState().ask(`Delete “${r.name}”?`, 'The project folder moves to the Recycle Bin, so you can restore it from there.', { confirmLabel: 'Delete', danger: true }))
              await refresh(api.invoke('project:delete', { folder: r.folder }))
          }}>Delete</Btn>
        </div>
      ))}
      {renaming && (
        <Modal title="Rename project" onClose={() => setRenaming(null)} actions={<>
          <Btn onClick={() => setRenaming(null)}>Cancel</Btn>
          <Btn className="primary" disabledReason={name.trim() ? undefined : 'Enter a name.'} onClick={async () => { const r = renaming; setRenaming(null); await refresh(api.invoke('project:rename', { folder: r.folder, name })) }}>Rename</Btn>
        </>}>
          <input data-autofocus aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} />
        </Modal>
      )}
    </div>
  )
}
