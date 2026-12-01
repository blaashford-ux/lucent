import { useEffect, useMemo, useState } from 'react'
import { PART_LABEL, PART_ORDER, applySetup, describeParts, mergeSetups, partSummary, type SetupData } from '@core/setup'
import type { RecentProject } from '@core/types'
import { api, errorInfo } from '../api'
import { DEFAULT_FORM, useApp } from '../store'
import { snapshotFromSavedForm } from '../setups'
import { Btn, Modal } from './ui'
import { useAssets, useSetups } from './SetupDialogs'

/** New project, optionally starting from saved setups applied in order (later ones win) or another project's settings (P6). */
export function NewProjectDialog() {
  const close = () => { useApp.setState({ setupNewProject: [] }); useApp.getState().openDialog(null) }
  const setups = useSetups()
  const assets = useAssets()
  const pre = useApp((s) => s.setupNewProject)
  const [name, setName] = useState('')
  const [ticked, setTicked] = useState<string[]>(pre)
  const [recent, setRecent] = useState<RecentProject[]>([])
  const [from, setFrom] = useState('')
  const [fromSnap, setFromSnap] = useState<{ name: string; snap: SetupData } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { void api.invoke('project:recent', undefined).then(setRecent) }, [])
  useEffect(() => {
    if (!from) return setFromSnap(null)
    void api.invoke('project:peek', { folder: from }).then((r) => {
      const snap = snapshotFromSavedForm(r.form, DEFAULT_FORM, r.style, r.dpi)
      setFromSnap(snap ? { name: r.name, snap } : null)
    }).catch(() => setFromSnap(null))
  }, [from])

  // The order they were ticked in is the order they apply in; later ones win.
  const chosen = ticked.map((id) => setups.find((s) => s.id === id)!).filter(Boolean)
  const shown = [...chosen, ...setups.filter((s) => !ticked.includes(s.id))]
  const merged = useMemo(() => {
    const list = [...(fromSnap ? [{ name: `${fromSnap.name} (its current settings)`, parts: fromSnap.snap }] : []), ...chosen.map((s) => ({ name: s.name, parts: s.parts }))]
    return mergeSetups(list)
  }, [chosen.map((s) => s.id + s.updatedAt).join('|'), fromSnap])
  const missing = useMemo(() => {
    const r = applySetup({}, merged.data, Object.fromEntries(PART_ORDER.map((p) => [p, { apply: true, mode: 'replace' as const }])), { styleLocked: false, allowStyle: true, assetExists: (id) => assets.some((a) => a.id === id) })
    return r.missing
  }, [merged, assets.length])

  const move = (id: string, d: -1 | 1) => setTicked((o) => { const i = o.indexOf(id), j = i + d; if (i < 0 || j < 0 || j >= o.length) return o; const n = [...o]; [n[i], n[j]] = [n[j], n[i]]; return n })
  const create = async () => {
    if (!name.trim()) return
    setBusy(true)
    try {
      await useApp.getState().createProject(name.trim())
      if (Object.keys(merged.data).length) {
        // the new project keeps its own copy of every image, so deleting a setup later changes nothing here (P7)
        const own = await api.invoke('setup:materialize', { parts: merged.data })
        await useApp.getState().setProjectDefaults(own)
      }
      close()
    } catch (e) { useApp.getState().toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }); setBusy(false) }
  }
  return (
    <Modal title="New project" wide onClose={close} actions={
      <><Btn onClick={close}>Cancel</Btn><Btn className="primary" disabledReason={busy ? 'Creating…' : name.trim() ? undefined : 'Enter a project name.'} onClick={() => void create()}>Create project</Btn></>
    }>
      <div className="row" style={{ alignItems: 'flex-start', gap: 20 }} data-testid="new-project">
        <div className="col" style={{ width: 340, flex: 'none' }}>
          <label className="lab" htmlFor="np-name">Project name</label>
          <input id="np-name" data-autofocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void create()} placeholder="Mountain pass" />
          <div className="lab">Start with setups (later ones win)</div>
          {setups.length === 0 && <div className="muted">No saved setups yet. You can still create the project and save setups later.</div>}
          {shown.map((s) => {
            const on = ticked.includes(s!.id)
            const pos = chosen.findIndex((c) => c.id === s!.id)
            return (
              <div key={s!.id} className="box row" data-testid="np-setup" style={{ padding: '8px 10px', gap: 10, borderColor: on ? 'var(--accent)' : undefined }}>
                <input type="checkbox" aria-label={`Start with ${s!.name}`} checked={on} onChange={(e) => setTicked((t) => (e.target.checked ? [...t, s!.id] : t.filter((x) => x !== s!.id)))} />
                <div className="grow"><strong>{s!.name}</strong><div className="muted">{describeParts(s!.parts)}</div></div>
                <span>{on ? pos + 1 : ''}</span>
                <Btn small ariaLabel={`Move ${s!.name} up`} disabledReason={on ? (pos === 0 ? 'Already first.' : undefined) : 'Tick it first.'} onClick={() => move(s!.id, -1)}>↑</Btn>
                <Btn small ariaLabel={`Move ${s!.name} down`} disabledReason={on ? (pos === chosen.length - 1 ? 'Already last.' : undefined) : 'Tick it first.'} onClick={() => move(s!.id, 1)}>↓</Btn>
              </div>
            )
          })}
          <label className="lab" htmlFor="np-from">Or copy current settings from</label>
          <select id="np-from" value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">No project</option>
            {recent.map((r) => <option key={r.folder} value={r.folder}>{r.name}</option>)}
          </select>
          {from && !fromSnap && <div className="muted">That project has no saved settings yet.</div>}
        </div>
        <div className="col grow" data-testid="np-preview">
          <h3 style={{ margin: 0 }}>What the project starts with</h3>
          {Object.keys(merged.data).length === 0 && <div className="muted">Nothing yet: it starts with default settings. Tick a setup to see the combined result here.</div>}
          {PART_ORDER.filter((p) => merged.data[p] !== undefined).map((p) => (
            <div key={p} className="col" style={{ gap: 4 }} data-part={p}>
              <div className="row" style={{ justifyContent: 'space-between' }}><span className="lab">{PART_LABEL[p]}</span><span className="muted">from {merged.from[p]}</span></div>
              <div className="box" style={{ padding: '8px 10px' }}>{partSummary(merged.data, p) || '(empty)'}</div>
            </div>
          ))}
          {missing.length > 0 && <div className="warn" data-testid="np-missing">Not in your library, will be skipped: {missing.join(', ')}.</div>}
        </div>
      </div>
    </Modal>
  )
}
