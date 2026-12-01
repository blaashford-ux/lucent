import { useEffect, useMemo, useRef, useState } from 'react'
import type { Asset } from '@core/library'
import {
  PART_LABEL, PART_ORDER, applySetup, isPromptOnly, nonEmptyParts, partSummary, partsOf, pick, previewChanges, describeParts,
  type ApplyMode, type Choices, type PartName, type SetupData, type SetupRecord
} from '@core/setup'
import type { ImportPreviewItem, ImportDecision } from '@core/ipc'
import { api, errorInfo } from '../api'
import { useApp } from '../store'
import { Btn, Modal } from './ui'

/** Library setups, refreshed whenever a setup changes anywhere in the app. */
export function useSetups() {
  const version = useApp((s) => s.setupsVersion)
  const [list, setList] = useState<SetupRecord[]>([])
  useEffect(() => { void api.invoke('setup:list', undefined).then(setList) }, [version])
  return list
}

export function useAssets() {
  const version = useApp((s) => s.setupsVersion)
  const [list, setList] = useState<Asset[]>([])
  useEffect(() => { void api.invoke('lib:assets', {}).then(setList) }, [version])
  return list
}

export const bumpSetups = () => useApp.setState((s) => ({ setupsVersion: s.setupsVersion + 1 }))

const TEXT_PARTS: PartName[] = ['style', 'subject', 'background']
const modeOptions = (p: PartName): [ApplyMode, string][] => (TEXT_PARTS.includes(p) ? [['replace', 'Replace'], ['append', 'Append']] : p === 'keep' || p === 'cast' ? [['replace', 'Replace'], ['add', 'Add']] : [['replace', 'Replace']])

/** Choose which parts of a setup to apply and how, see what would change, then apply. One undo step; never generates (P4). */
export function ApplyPanel(p: { setup: SetupRecord; onDone?: () => void; actions?: React.ReactNode }) {
  const doc = useApp((s) => s.doc)
  const styleLockedNow = useApp((s) => !!s.doc?.styleLocked)
  const assets = useAssets()
  const [exists, setExists] = useState<Record<string, boolean>>({})
  const current = useApp((s) => s.captureSetup)()
  const parts = partsOf(p.setup.parts)
  const [choices, setChoices] = useState<Choices>({})

  useEffect(() => {
    const c: Choices = {}
    for (const part of parts) c[part] = { apply: !(part === 'style' && styleLockedNow), mode: 'replace' } // a locked style starts unticked (P5)
    setChoices(c)
  }, [p.setup.id, p.setup.updatedAt, styleLockedNow])

  const refs = useMemo(() => [...(p.setup.parts.style?.refs ?? []), ...(p.setup.parts.keep?.refs ?? [])], [p.setup])
  useEffect(() => {
    if (!refs.length) return setExists({})
    void api.invoke('ref:check', { refs }).then((r) => setExists(Object.fromEntries(refs.map((x, i) => [x, r[i]]))))
  }, [refs.join('|')])

  const ctxBase = {
    assetExists: (id: string) => assets.some((a) => a.id === id),
    assetName: (id: string) => assets.find((a) => a.id === id)?.name ?? 'unknown',
    fileExists: (r: string) => exists[r] !== false
  }
  const ticked = parts.filter((x) => choices[x]?.apply)
  const result = applySetup(current, p.setup.parts, choices, { styleLocked: styleLockedNow, allowStyle: true, ...ctxBase })
  const changes = previewChanges(current, result)
  const setChoice = (part: PartName, patch: Partial<{ apply: boolean; mode: ApplyMode }>) => setChoices((c) => ({ ...c, [part]: { ...c[part]!, ...patch } }))
  const st = useApp.getState
  const loadedName = useApp((s) => s.loadedSetup?.name)

  const apply = async () => {
    const store = st()
    let unlock = false
    if (choices.style?.apply && styleLockedNow) {
      const ok = await store.ask('Unlock the style?', 'Applying a style replaces the locked one and creates a new style version. Earlier images keep the style they were made with.', { confirmLabel: 'Unlock and apply' })
      if (!ok) return
      unlock = true
    }
    // The project keeps its own copy of the images it uses, so deleting this setup later changes nothing here (P7).
    const materialized = await api.invoke('setup:materialize', { parts: p.setup.parts })
    const exists2 = Object.fromEntries(await Promise.all([...(materialized.style?.refs ?? []), ...(materialized.keep?.refs ?? [])].map(async (r) => [r, (await api.invoke('ref:check', { refs: [r] }))[0]])))
    const res = applySetup(store.captureSetup(), materialized, choices, { styleLocked: styleLockedNow && !unlock, allowStyle: unlock, ...ctxBase, fileExists: (r) => exists2[r] !== false && r.startsWith('p:') })
    await store.applySnapshot(`Apply setup “${p.setup.name}”`, res.next, unlock)
    useApp.setState({ loadedSetup: { id: p.setup.id, name: p.setup.name } })
    store.toast({ kind: 'info', text: res.missing.length ? `Applied ${res.applied.length} part${res.applied.length === 1 ? '' : 's'}. Missing and skipped: ${res.missing.join(', ')}.` : `Applied ${res.applied.length} part${res.applied.length === 1 ? '' : 's'}. Nothing was generated.` })
    p.onDone?.()
  }

  const noDoc = !doc
  return (
    <div className="col" data-testid="apply-panel" style={{ gap: 8 }}>
      <div className="lab">Tick what to apply</div>
      {PART_ORDER.map((part) => {
        const has = p.setup.parts[part] !== undefined
        const c = choices[part]
        return (
          <div key={part} className="box row" data-part={part} style={{ padding: '10px 12px', gap: 12 }}>
            <input id={`ap-${part}`} type="checkbox" checked={!!c?.apply && has} disabled={!has} onChange={(e) => setChoice(part, { apply: e.target.checked })} aria-label={`Apply ${PART_LABEL[part]}`} />
            <label htmlFor={`ap-${part}`} style={{ width: 150 }}>{PART_LABEL[part]}</label>
            <div className="grow" style={{ color: has ? '#c3c8d1' : 'var(--muted)' }}>
              {has ? partSummary(p.setup.parts, part) : 'Not in this setup'}
              {part === 'style' && has && styleLockedNow && <div className="warn" style={{ marginTop: 3 }} data-testid="style-lock-warning">Current style is locked. Unlock to apply; creates a new version.</div>}
            </div>
            {has && modeOptions(part).length > 1 && (
              <select aria-label={`How to apply ${PART_LABEL[part]}`} value={c?.mode ?? 'replace'} onChange={(e) => setChoice(part, { mode: e.target.value as ApplyMode })}>
                {modeOptions(part).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            )}
          </div>
        )
      })}
      {changes.length > 0 && (
        <div className="box col" style={{ padding: 10, gap: 4 }} data-testid="apply-preview">
          <div className="lab">What will change</div>
          {changes.map((c) => (
            <div key={c.part} className="row" style={{ gap: 8, alignItems: 'baseline' }}>
              <strong style={{ width: 150, flex: 'none' }}>{PART_LABEL[c.part]}</strong>
              <span className="muted" style={{ textDecoration: c.changed ? 'line-through' : 'none' }}>{c.before}</span>
              <span>{c.changed ? '→ ' + c.after : '(no change)'}</span>
            </div>
          ))}
          {result.missing.length > 0 && <div className="warn" data-testid="apply-missing">Not available here, will be skipped: {result.missing.join(', ')}.</div>}
        </div>
      )}
      {loadedName && <div className="muted">Loaded setup: {loadedName}</div>}
      <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        {p.actions}
        <Btn className="on" disabledReason={noDoc ? 'Open or create an image first, then apply.' : ticked.length === 0 ? 'Tick at least one part.' : undefined} onClick={() => void apply()}>
          Apply {ticked.length} part{ticked.length === 1 ? '' : 's'}
        </Btn>
      </div>
    </div>
  )
}

/** Save what is on screen as a setup. Needs no generation; non-empty parts start ticked (P1). Can update a loaded setup (P8). */
export function SaveSetupDialog() {
  const close = () => useApp.getState().openDialog(null)
  const snap = useApp((s) => s.captureSetup)()
  const loaded = useApp((s) => s.loadedSetup)
  const only = useApp((s) => s.saveOnly)
  const initial = useMemo(() => (only ? [only] : nonEmptyParts(snap)), [])
  const [ticked, setTicked] = useState<PartName[]>(initial)
  const [name, setName] = useState('')
  const [fav, setFav] = useState(false)
  const [mode, setMode] = useState<'new' | 'update'>('new')
  const toast = useApp((s) => s.toast)
  const save = async () => {
    const parts = pick(snap, ticked)
    try {
      if (mode === 'update' && loaded) {
        if (!(await useApp.getState().ask(`Update “${loaded.name}”?`, 'Its saved parts are replaced with what is on screen now. Existing projects and past images are not changed.', { confirmLabel: 'Update setup' }))) return
        await api.invoke('setup:update', { id: loaded.id, patch: { parts } })
        toast({ kind: 'info', text: `Updated “${loaded.name}”.` })
      } else {
        const rec = await api.invoke('setup:save', { name: name.trim(), parts, favourite: fav })
        toast({ kind: 'info', text: `Saved setup “${rec.name}”.` })
      }
      bumpSetups()
      close()
    } catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
  }
  const nameOk = mode === 'update' || name.trim().length > 0
  return (
    <Modal title={only ? 'Save prompt' : 'Save setup'} onClose={() => { useApp.setState({ saveOnly: null }); close() }} actions={
      <>
        <Btn onClick={() => { useApp.setState({ saveOnly: null }); close() }}>Cancel</Btn>
        <Btn className="primary" disabledReason={!nameOk ? 'Give it a name.' : ticked.length === 0 ? 'Tick at least one part.' : undefined} onClick={() => void save()}>{mode === 'update' ? 'Update setup' : 'Save setup'}</Btn>
      </>
    }>
      <div className="col" data-testid="save-setup">
        {loaded && !only && (
          <div className="row">
            <label className="row"><input type="radio" name="sm" checked={mode === 'new'} onChange={() => setMode('new')} /> Save as new</label>
            <label className="row"><input type="radio" name="sm" checked={mode === 'update'} onChange={() => setMode('update')} /> Update “{loaded.name}”</label>
          </div>
        )}
        {mode === 'new' && (<><label className="lab" htmlFor="ss-name">Name</label><input id="ss-name" data-autofocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && nameOk && ticked.length && void save()} placeholder="Gritty painterly" /></>)}
        <div className="lab">Tick the parts to save</div>
        {PART_ORDER.map((part) => {
          const empty = !nonEmptyParts(snap).includes(part)
          if (only && part !== only) return null
          return (
            <label key={part} className="box row" style={{ padding: '8px 10px', gap: 10 }}>
              <input type="checkbox" checked={ticked.includes(part)} aria-label={`Save ${PART_LABEL[part]}`} onChange={(e) => setTicked((t) => (e.target.checked ? [...t, part] : t.filter((x) => x !== part)))} />
              <span style={{ width: 150 }}>{PART_LABEL[part]}</span>
              <span className="muted grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{empty ? 'Empty right now' : partSummary(snap, part)}</span>
            </label>
          )
        })}
        {mode === 'new' && <label className="row"><input type="checkbox" checked={fav} onChange={(e) => setFav(e.target.checked)} /> Favourite</label>}
      </div>
    </Modal>
  )
}

/** Pick a saved setup and apply it (Ctrl+Shift+O). */
export function LoadSetupDialog() {
  const close = () => useApp.getState().openDialog(null)
  const setups = useSetups()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string | null>(null)
  const list = setups.filter((s) => s.name.toLowerCase().includes(q.toLowerCase()))
  const cur = setups.find((s) => s.id === sel) ?? null
  return (
    <Modal title="Load setup" wide onClose={close} actions={<Btn onClick={close}>Close</Btn>}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16 }} data-testid="load-setup">
        <div className="col" style={{ width: 240, flex: 'none' }}>
          <input aria-label="Search setups" data-autofocus placeholder="Search setups" value={q} onChange={(e) => setQ(e.target.value)} />
          {setups.length === 0 && <div className="muted">No saved setups yet. Use Save setup to make one.</div>}
          {list.map((s) => (
            <button key={s.id} type="button" className="box" style={{ textAlign: 'left', borderColor: s.id === sel ? 'var(--accent)' : undefined }} onClick={() => setSel(s.id)}>
              <strong>{s.name}</strong><div className="muted" style={{ marginTop: 2 }}>{describeParts(s.parts)}</div>
            </button>
          ))}
        </div>
        <div className="grow">{cur ? <ApplyPanel setup={cur} onDone={close} /> : <div className="muted">Choose a setup to see what it holds.</div>}</div>
      </div>
    </Modal>
  )
}

/** Saved menu on a prompt field: search, insert (replace or append) and save the current text, without leaving the screen (P2). */
export function SavedMenu(p: { part: 'style' | 'subject' | 'background'; text: string; locked?: boolean }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [name, setName] = useState('')
  const setups = useSetups()
  const ref = useRef<HTMLDivElement>(null)
  const toast = useApp((s) => s.toast)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); e.stopPropagation() } }
    window.addEventListener('mousedown', away)
    window.addEventListener('keydown', esc, true)
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc, true) }
  }, [open])
  const recentAll = useApp((s) => s.recentPrompts)
  const recent = p.part === 'subject' ? recentAll : []
  const mine = setups.filter((s) => isPromptOnly(s.parts) && s.parts[p.part] !== undefined && (s.name + (s.parts[p.part] as { text: string }).text).toLowerCase().includes(q.toLowerCase()))
  const insert = async (s: SetupRecord, mode: 'replace' | 'append') => {
    const store = useApp.getState()
    const cur = store.captureSetup()
    const r = applySetup(cur, s.parts, { [p.part]: { apply: true, mode } }, { styleLocked: !!store.doc?.styleLocked, allowStyle: false })
    await store.applySnapshot(`Insert saved ${p.part}`, r.next)
    setOpen(false)
  }
  const save = async () => {
    const text = p.text.trim()
    const parts: SetupData = p.part === 'style' ? { style: { text, refs: [] } } : p.part === 'subject' ? { subject: { text } } : { background: { text } }
    await api.invoke('setup:save', { name: name.trim(), parts })
    bumpSetups()
    toast({ kind: 'info', text: `Saved “${name.trim()}”.` })
    setName('')
    setOpen(false)
  }
  return (
    <span ref={ref} style={{ position: 'relative' }}>
      <Btn small ariaLabel={`Saved ${p.part} prompts`} onClick={() => setOpen((o) => !o)}>Saved</Btn>
      {open && (
        <div className="menu" role="dialog" aria-label={`Saved ${p.part} prompts`} style={{ top: 28, right: 0, left: 'auto', minWidth: 300, padding: 8 }} data-testid="saved-menu">
          <input aria-label="Search saved prompts" autoFocus placeholder="Search saved prompts" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 6 }} />
          {recent.length > 0 && (
            <div className="col" style={{ gap: 4, marginBottom: 6 }} data-testid="recent-prompts">
              <div className="lab">Recent</div>
              {recent.filter((r) => r.toLowerCase().includes(q.toLowerCase())).slice(0, 6).map((r) => (
                <button key={r} type="button" className="box" style={{ textAlign: 'left', padding: '4px 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r}
                  onClick={() => { void useApp.getState().applySnapshot('Insert recent prompt', { subject: { text: r } }); setOpen(false) }}>{r}</button>
              ))}
            </div>
          )}
          <div className="col" style={{ maxHeight: 220, overflow: 'auto', gap: 4 }}>
            {mine.length === 0 && <div className="muted" style={{ padding: 6 }}>{setups.some((s) => isPromptOnly(s.parts) && s.parts[p.part] !== undefined) ? 'Nothing matches.' : `No saved ${p.part} prompts yet. Type one and save it below.`}</div>}
            {mine.map((s) => (
              <div key={s.id} className="box col" style={{ padding: 6, gap: 4 }} data-testid="saved-item">
                <strong>{s.name}</strong>
                <span className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{(s.parts[p.part] as { text: string }).text}</span>
                <div className="row" style={{ gap: 4 }}>
                  <Btn small disabledReason={p.locked ? 'The style is locked. Unlock it first.' : undefined} onClick={() => void insert(s, 'replace')}>Replace</Btn>
                  <Btn small disabledReason={p.locked ? 'The style is locked. Unlock it first.' : undefined} onClick={() => void insert(s, 'append')}>Append</Btn>
                </div>
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <input aria-label="Name for this saved prompt" placeholder="Name to save this text as" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1 }} />
            <Btn small className="primary" disabledReason={!p.text.trim() ? 'There is no text to save.' : !name.trim() ? 'Give it a name.' : undefined} onClick={() => void save()}>Save</Btn>
          </div>
        </div>
      )}
    </span>
  )
}

/** Import: see what is in the file, and for each name clash choose keep both, replace or skip (P9). */
export function ImportSetupsDialog(p: { path: string; items: ImportPreviewItem[]; onClose: () => void }) {
  const [dec, setDec] = useState<Record<string, ImportDecision>>(() => Object.fromEntries(p.items.map((i) => [i.name, 'both' as ImportDecision])))
  const toast = useApp((s) => s.toast)
  const go = async () => {
    try {
      const r = await api.invoke('setup:importApply', { path: p.path, decisions: dec })
      bumpSetups()
      toast({ kind: 'info', text: `Imported ${r.imported} setup${r.imported === 1 ? '' : 's'}${r.skipped ? `, skipped ${r.skipped}` : ''}.` })
      p.onClose()
    } catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
  }
  return (
    <Modal title="Import setups" onClose={p.onClose} actions={<><Btn onClick={p.onClose}>Cancel</Btn><Btn className="primary" onClick={() => void go()}>Import</Btn></>}>
      <div className="col" data-testid="import-dialog">
        {p.items.map((i) => (
          <div key={i.name} className="box row" style={{ padding: 8, gap: 10 }}>
            <div className="grow"><strong>{i.name}</strong><div className="muted">{i.summary}</div>{i.clashWith && <div className="warn">You already have a setup with this name.</div>}</div>
            {i.clashWith ? (
              <select aria-label={`What to do with ${i.name}`} value={dec[i.name]} onChange={(e) => setDec((d) => ({ ...d, [i.name]: e.target.value as ImportDecision }))}>
                <option value="both">Keep both</option><option value="replace">Replace mine</option><option value="skip">Skip</option>
              </select>
            ) : <span className="muted">New</span>}
          </div>
        ))}
      </div>
    </Modal>
  )
}
