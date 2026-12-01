import { useState } from 'react'
import { PART_LABEL, PART_ORDER, describeParts, partsOf, type PartName, type SetupRecord } from '@core/setup'
import type { ImportPreviewItem } from '@core/ipc'
import { api, errorInfo } from '../api'
import { ApplyPanel, ImportSetupsDialog, bumpSetups, useSetups } from '../components/SetupDialogs'
import { Btn, Empty, Modal } from '../components/ui'
import { useApp } from '../store'

type Filter = 'all' | 'prompts' | 'cast' | 'favourites'

function EditDialog(p: { setup: SetupRecord; onClose: () => void }) {
  const [name, setName] = useState(p.setup.name)
  const [parts, setParts] = useState(structuredClone(p.setup.parts))
  const [fav, setFav] = useState(p.setup.favourite)
  const toast = useApp((s) => s.toast)
  const text = (part: 'style' | 'subject' | 'background') => {
    const v = parts[part] as { text: string } | undefined
    if (!v) return null
    return (
      <div key={part} className="col">
        <label className="lab" htmlFor={`ed-${part}`}>{PART_LABEL[part]}</label>
        <textarea id={`ed-${part}`} value={v.text} style={{ height: 64 }} onChange={(e) => setParts((x) => ({ ...x, [part]: { ...(x[part] as object), text: e.target.value } }))} />
      </div>
    )
  }
  const save = async () => {
    try {
      await api.invoke('setup:update', { id: p.setup.id, patch: { name: name.trim(), favourite: fav, parts } })
      bumpSetups(); p.onClose()
    } catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
  }
  return (
    <Modal title="Edit setup" onClose={p.onClose} actions={<><Btn onClick={p.onClose}>Cancel</Btn><Btn className="primary" disabledReason={name.trim() ? undefined : 'Give it a name.'} onClick={() => void save()}>Save changes</Btn></>}>
      <div className="col" data-testid="edit-setup">
        <label className="lab" htmlFor="ed-name">Name</label>
        <input id="ed-name" data-autofocus value={name} onChange={(e) => setName(e.target.value)} />
        {text('style')}{text('subject')}{text('background')}
        <label className="row"><input type="checkbox" checked={fav} onChange={(e) => setFav(e.target.checked)} /> Favourite</label>
        <div className="lab">Parts</div>
        {partsOf(parts).map((part) => (
          <div key={part} className="row"><span className="grow">{PART_LABEL[part]}</span>
            <Btn small className="danger" disabledReason={partsOf(parts).length <= 1 ? 'A setup needs at least one part. Delete the setup instead.' : undefined} onClick={() => setParts((x) => { const n = { ...x }; delete n[part]; return n })}>Remove part</Btn></div>
        ))}
      </div>
    </Modal>
  )
}

export function Setups() {
  const setups = useSetups()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [contents, setContents] = useState<'' | PartName>('')
  const [sel, setSel] = useState<string | null>(null)
  const [editing, setEditing] = useState<SetupRecord | null>(null)
  const [imp, setImp] = useState<{ path: string; items: ImportPreviewItem[] } | null>(null)
  const { ask, toast, openDialog } = useApp()
  const doc = useApp((s) => s.doc)

  const list = setups.filter((s) => {
    if (q && !`${s.name} ${describeParts(s.parts)}`.toLowerCase().includes(q.toLowerCase())) return false
    if (filter === 'favourites' && !s.favourite) return false
    if (filter === 'cast' && !s.parts.cast) return false
    if (filter === 'prompts' && !(partsOf(s.parts).length === 1 && ['style', 'subject', 'background'].includes(partsOf(s.parts)[0]))) return false
    if (contents && s.parts[contents] === undefined) return false
    return true
  })
  const cur = setups.find((s) => s.id === sel) ?? list[0] ?? null
  const fail = (e: unknown) => toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) })

  return (
    <div className="body" style={{ flex: 1, minWidth: 0 }} data-testid="view-setups">
      <section className="col" style={{ width: 380, padding: 20, borderRight: '1px solid var(--border)', flex: 'none', overflow: 'auto' }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Setups</h1>
        <input aria-label="Search setups" placeholder="Search setups" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {(['all', 'prompts', 'cast', 'favourites'] as Filter[]).map((f) => <Btn key={f} small on={filter === f} onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</Btn>)}
        </div>
        <select aria-label="Filter by contents" value={contents} onChange={(e) => setContents(e.target.value as '')}>
          <option value="">Any contents</option>
          {PART_ORDER.map((p) => <option key={p} value={p}>Has {PART_LABEL[p].toLowerCase()}</option>)}
        </select>
        {setups.length === 0 && <Empty title="No saved setups yet">Save one from the Editor with Save setup, or import a file. A setup can hold a style, prompts, a cast, generation settings and sizes.</Empty>}
        {setups.length > 0 && list.length === 0 && <div className="muted">Nothing matches. Clear the search or filters.</div>}
        {list.map((s) => (
          <button key={s.id} type="button" className="box" data-testid="setup-item" style={{ textAlign: 'left', padding: '10px 12px', borderColor: s.id === cur?.id ? 'var(--accent)' : undefined }} onClick={() => setSel(s.id)}>
            <strong>{s.favourite ? '★ ' : ''}{s.name}</strong>
            <div className="muted" style={{ marginTop: 4 }}>{describeParts(s.parts)}</div>
          </button>
        ))}
        <div className="row" style={{ marginTop: 'auto' }}>
          <Btn style={{ flex: 1 }} disabledReason={useApp.getState().project ? undefined : 'Open a project first.'} onClick={() => { useApp.setState({ saveOnly: null }); openDialog('saveSetup') }}>New setup</Btn>
          <Btn style={{ flex: 1 }} onClick={async () => { try { const r = await api.invoke('setup:importPreview', undefined); if (r) setImp(r) } catch (e) { fail(e) } }}>Import file</Btn>
        </div>
        <Btn disabledReason={setups.length ? undefined : 'There is nothing to export yet.'} onClick={async () => { const r = await api.invoke('setup:export', { ids: setups.map((s) => s.id) }); if (r) toast({ kind: 'info', text: `Exported ${setups.length} setups to ${r.path}` }) }}>Export all</Btn>
      </section>
      <main className="col" style={{ flex: 1, minWidth: 0, padding: '20px 24px', overflow: 'auto' }}>
        {!cur ? <Empty title="Choose a setup">Pick a setup on the left to see its parts and apply them.</Empty> : (
          <>
            <div className="row">
              <h2 style={{ margin: '0 auto 0 0', fontSize: 18 }} data-testid="setup-title">{cur.name}</h2>
              <Btn onClick={async () => { await api.invoke('setup:update', { id: cur.id, patch: { favourite: !cur.favourite } }); bumpSetups() }}>{cur.favourite ? '★ Favourite' : '☆ Favourite'}</Btn>
              <Btn onClick={() => setEditing(cur)}>Edit</Btn>
              <Btn onClick={async () => { const d = await api.invoke('setup:duplicate', { id: cur.id }); setSel(d.id); bumpSetups() }}>Duplicate</Btn>
              <Btn onClick={async () => { const r = await api.invoke('setup:export', { ids: [cur.id] }); if (r) toast({ kind: 'info', text: `Exported to ${r.path}` }) }}>Export</Btn>
              <Btn className="danger" onClick={async () => { if (await ask(`Delete “${cur.name}”?`, 'Projects and past images that used it are not changed; they keep their own copy.', { confirmLabel: 'Delete', danger: true })) { await api.invoke('setup:delete', { id: cur.id }); setSel(null); bumpSetups() } }}>Delete</Btn>
            </div>
            <ApplyPanel setup={cur} actions={
              <>
                <Btn disabledReason={doc ? undefined : 'Open an image first. Update copies the current screen into this setup.'} onClick={async () => {
                  if (!(await ask(`Update “${cur.name}” from the current screen?`, 'Its saved parts are replaced with what is on screen now. Existing projects and past images are not changed.', { confirmLabel: 'Update setup' }))) return
                  const snap = useApp.getState().captureSetup()
                  const parts = Object.fromEntries(partsOf(cur.parts).map((p) => [p, snap[p]]))
                  await api.invoke('setup:update', { id: cur.id, patch: { parts } }); bumpSetups(); toast({ kind: 'info', text: `Updated “${cur.name}”.` })
                }}>Update from current screen</Btn>
                <Btn onClick={() => { useApp.setState({ setupNewProject: [cur.id] }); openDialog('newProject') }}>Start new project</Btn>
              </>
            } />
          </>
        )}
      </main>
      {editing && <EditDialog setup={editing} onClose={() => setEditing(null)} />}
      {imp && <ImportSetupsDialog path={imp.path} items={imp.items} onClose={() => setImp(null)} />}
    </div>
  )
}
