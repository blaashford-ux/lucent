import { useEffect, useMemo, useState } from 'react'
import { isLibraryMode, type GenMode } from '@core/types'
import { api, fileUrl } from '../api'
import { Btn, Empty } from '../components/ui'
import { timeAgo, usd } from '../components/format'
import { useImg } from '../engine/images'
import { buildTree } from '@core/tree'
import { useApp } from '../store'

function Thumb({ rel }: { rel?: string }) {
  const img = useImg(rel)
  return img && rel ? <img src={fileUrl(rel)} alt="" style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 4, background: 'var(--bg-deep)' }} /> : <div style={{ width: 64, height: 48, borderRadius: 4, background: 'var(--bg-deep)' }} />
}

export function History() {
  const { jobs, doc, docs, openDoc, projectSpent, branchFrom, openVersion, restoreSettings, deleteGen, toggleFavourite, ask, setCompare, setView, focusGen } = useApp()
  const [q, setQ] = useState('')
  const [mode, setMode] = useState<'all' | GenMode>('all')
  const [status, setStatus] = useState<'all' | 'accepted' | 'open' | 'discarded' | 'failed'>('all')
  const [favOnly, setFavOnly] = useState(false)
  /** 'image' (this one and its branches), 'project', 'library', or the id of one image. */
  const [scope, setScope] = useState('image')
  const nameOf = (id: string | null) => docs.find((d) => d.id === id)?.name ?? ''
  const [picked, setPicked] = useState<string[]>([])

  // The strip only holds recent jobs; the History view loads everything.
  useEffect(() => {
    void api.invoke('gen:list', { limit: 2000 }).then((all) =>
      useApp.setState((s) => {
        const merged = { ...s.jobs }
        for (const g of all) merged[g.id] = { ...(merged[g.id] ?? { elapsedMs: 0, receivedAt: Date.now(), queuePosition: 0 }), ...g }
        return { jobs: merged }
      })
    )
  }, [])

  const all = Object.values(jobs)
  // "This image" means this image and every branch of it, in one tree, so branching never hides the older versions.
  const family = useMemo(() => {
    const ids = new Set<string>()
    if (!doc) return ids
    const parentOf = new Map(docs.map((d) => [d.id, d.parentDocumentId]))
    let root = doc.id
    for (let i = 0; i < 100 && parentOf.get(root); i++) root = parentOf.get(root)!
    for (const d of docs) {
      let cur: string | null = d.id
      for (let i = 0; i < 100 && cur; i++) { if (cur === root) { ids.add(d.id); break } cur = parentOf.get(cur) ?? null }
    }
    return ids
  }, [docs, doc?.id])
  const currentGens = new Set((doc?.layers ?? []).map((l) => l.generationId).filter(Boolean))
  const tree = useMemo(() => buildTree(all.filter((j) => {
    const image = j.documentId ?? (j.request as { sourceDocumentId?: string }).sourceDocumentId
    if (scope === 'project') return true
    if (scope === 'library') return isLibraryMode(j.mode)
    if (scope === 'image') return !!image && family.has(image)
    return image === scope
  })), [jobs, scope, family])
  const rows = tree.filter(({ job: j }) => {
    if (mode !== 'all' && j.mode !== mode) return false
    if (favOnly && !j.favourite) return false
    if (status === 'accepted' && !j.accepted) return false
    if (status === 'open' && !(j.status === 'done' && !j.accepted && !j.discarded)) return false
    if (status === 'discarded' && !j.discarded) return false
    if (status === 'failed' && j.status !== 'failed' && j.status !== 'cancelled') return false
    if (q && !`${j.prompt} ${j.fields.subject} ${j.fields.background} ${j.fields.style}`.toLowerCase().includes(q.toLowerCase())) return false
    return true
  })

  const compareSel = () => {
    const ids = picked.map((p) => `${p}:0`)
    setCompare({ open: true, a: ids[0], b: ids[1] ?? 'current' })
    setView('editor')
  }

  return (
    <div className="center" style={{ padding: 16, gap: 10, overflow: 'hidden' }} data-testid="view-history">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, marginRight: 12 }}>History</h2>
        <span className="muted" data-testid="history-spent" title="Everything this project has cost. See the Costs tab for each step.">Project spent {usd(projectSpent)}</span>
        <input aria-label="Search prompts" placeholder="Search prompts…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
        <select aria-label="Filter by mode" value={mode} onChange={(e) => setMode(e.target.value as 'all')}>
          <option value="all">All modes</option><option value="new">New</option><option value="inpaint">Inpaint</option><option value="markup">Markup</option><option value="edit">Edit</option><option value="outpaint">Outpaint</option><option value="sheet">Library sheet</option><option value="extract">Library extract</option>
        </select>
        <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as 'all')}>
          <option value="all">Any status</option><option value="accepted">Accepted</option><option value="open">Not accepted yet</option><option value="discarded">Discarded</option><option value="failed">Failed</option>
        </select>
        <select aria-label="Scope" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="image">This image and its branches</option><option value="project">Whole project</option><option value="library">Library items</option>
          <optgroup label="One image">{docs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>
        </select>
        <label className="row"><input type="checkbox" checked={favOnly} onChange={(e) => setFavOnly(e.target.checked)} /> Favourites</label>
        <span style={{ marginLeft: 'auto' }} />
        <Btn disabledReason={picked.length === 0 ? 'Tick one or two results to compare.' : picked.length > 2 ? 'Tick at most two.' : scope !== 'image' ? 'Compare works on the current image only.' : undefined} onClick={compareSel}>Compare ticked</Btn>
      </div>
      <div className="col" style={{ overflow: 'auto', flex: 1 }} data-testid="history-list">
        {rows.length === 0 && (
          <Empty title={all.length ? 'Nothing matches' : 'Nothing in History yet'}>
            {all.length ? 'Try clearing the search or filters.' : 'Every generation, including discarded ones, appears here once you generate. Nothing paid for is deleted silently.'}
          </Empty>
        )}
        {rows.map(({ job: j, depth, n }) => (
          <div key={j.id} className="box row" data-testid="history-row" data-gen={j.id} style={{ padding: 8, marginLeft: depth * 22, gap: 10, borderColor: focusGen === j.id ? 'var(--accent)' : undefined }}>
            <input type="checkbox" aria-label={`Select version ${n} to compare`} checked={picked.includes(j.id)} disabled={!j.files.length} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, j.id] : p.filter((x) => x !== j.id)))} />
            <button type="button" className="linklike" aria-label={`Open version ${n} in the editor`} title="Open this version in the editor" disabled={!j.files.length} onClick={() => void openVersion(j.id)}><Thumb rel={j.files[0]} /></button>
            <div className="grow col" style={{ gap: 2, minWidth: 0, cursor: j.files.length ? 'pointer' : undefined }} title={j.files.length ? 'Open this version in the editor' : undefined} onClick={() => { if (j.files.length) void openVersion(j.id) }}>
              <div className="row" style={{ gap: 8 }}>
                <strong>v{n}</strong><span>{j.mode}</span>
                <span className="muted">{timeAgo(j.createdAt)}</span><span className="muted">{usd(j.costUsd)}</span>
                {currentGens.has(j.id) && <span className="muted" data-testid="in-current" title="This version is a layer of the image you have open">● in open image</span>}
                {j.documentId && j.documentId !== doc?.id && <span className="muted" title="This version belongs to another image or branch">in “{nameOf(j.documentId)}”</span>}
                <span className="muted">{j.status === 'done' ? (isLibraryMode(j.mode) ? 'in library' : j.accepted ? 'accepted' : j.discarded ? 'discarded' : 'ready') : j.status}</span>
                {j.files.length > 1 && <span className="muted">{j.files.length} variants</span>}
              </div>
              <div className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={j.prompt}>{j.fields.subject || j.fields.background || j.fields.style || '(no text)'}</div>
              {j.error && <div className="err">{j.error.message}</div>}
            </div>
            <Btn small ariaLabel={j.favourite ? 'Remove favourite' : 'Favourite'} title="Favourite" onClick={() => void toggleFavourite(j.id)}>{j.favourite ? '★' : '☆'}</Btn>
            <Btn small disabledReason={isLibraryMode(j.mode) ? 'Library work is run from the Library.' : undefined} title="Put this prompt, selection and settings back on screen. Does not generate." onClick={() => void restoreSettings(j.id)}>Restore settings</Btn>
            {j.documentId && j.documentId !== doc?.id && <Btn small title={`Switch to the image “${nameOf(j.documentId)}” this version belongs to`} onClick={() => { void openDoc(j.documentId!); setView('editor') }}>Open that image</Btn>}
            <Btn small disabledReason={j.files.length ? undefined : 'This item has no image to branch from.'} title="Make a new image from the picture as it was at this version. The image you have open is not changed." onClick={async () => {
              if (await ask(`Branch from v${n}?`, `This makes a new image from this version. “${doc?.name ?? 'The current image'}” stays as it is and you can switch back to it from the Image list at the top.`, { confirmLabel: 'Branch' })) await branchFrom(j.id, 0)
            }}>Branch from here</Btn>
            <Btn small className="danger" onClick={async () => {
              if (await ask('Delete this history item?', 'Its files move to the Recycle Bin, so you can still restore them. Layers that use it block the delete.', { confirmLabel: 'Delete', danger: true })) await deleteGen(j.id)
            }}>Delete</Btn>
          </div>
        ))}
      </div>
    </div>
  )
}
