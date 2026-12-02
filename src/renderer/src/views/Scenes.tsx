import { useEffect, useMemo, useRef, useState } from 'react'
import type { Asset } from '@core/library'
import { CanvasDialog } from '../components/CanvasDialog'
import { ProjectImagePicker } from '../components/ProjectImages'
import { refUrl } from '../api'
import { AREA_COLOURS, assemblePassPrompt, defaultArea, numberLines, planScenePasses, type Area } from '@core/scene'
import type { CastMember } from '@core/setup'
import { libUrl } from '../api'
import { renderVersion } from '../components/Compare'
import { useAssets } from '../components/SetupDialogs'
import { Btn, Empty, Modal } from '../components/ui'
import { usd } from '../components/format'
import { useApp } from '../store'

/** The canvas with a draggable, resizable placement area per character ("paint where each character goes"). */
function AreaEditor() {
  const doc = useApp((s) => s.doc)
  const members = useApp((s) => s.form.cast.members)
  const setForm = useApp((s) => s.setForm)
  const sel = useApp((s) => s.sceneSelected)
  const form = useApp((s) => s.form)
  const host = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState(600)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setAvail(el.clientWidth))
    ro.observe(el)
    setAvail(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const dragRef = useRef<null | { id: string; kind: 'move' | 'resize'; sx: number; sy: number; area: Area }>(null)
  const sig = doc ? doc.layers.map((l) => `${l.file}${l.visible}${l.x}${l.y}`).join('|') + doc.width + doc.height : ''

  useEffect(() => {
    let alive = true
    const h = host.current
    if (!doc || !h) return
    void renderVersion({ id: 'scene', label: '', layers: doc.layers, size: { w: doc.width, h: doc.height } }).then((c) => {
      if (!alive) return
      c.style.cssText = 'width:100%;height:100%;display:block'
      h.replaceChildren(c)
      setVersion((v) => v + 1)
    })
    return () => { alive = false }
  }, [sig])
  void version

  const areaOf = (m: CastMember, i: number): Area => m.area ?? defaultArea(i, members.length)
  const patch = (id: string, area: Area) => setForm({ cast: { ...form.cast, members: form.cast.members.map((m) => (m.id === id ? { ...m, area } : m)) } })
  const point = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  if (!doc) return null
  // fit the picture inside the available width and 460px of height without stretching it
  const k = Math.min(avail / doc.width, 460 / doc.height)
  const dispW = Math.max(60, Math.round(doc.width * k)), dispH = Math.max(40, Math.round(doc.height * k))
  return (
    <div ref={wrap} style={{ width: '100%' }}>
    <div ref={box} data-testid="scene-canvas" style={{ position: 'relative', width: dispW, height: dispH, background: 'var(--bg-deep)', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden', touchAction: 'none', margin: '0 auto' }}
      onPointerMove={(e) => {
        const d = dragRef.current
        if (!d) return
        const p = point(e)
        const dx = p.x - d.sx, dy = p.y - d.sy
        if (d.kind === 'move') patch(d.id, { ...d.area, x: Math.max(0, Math.min(1 - d.area.w, d.area.x + dx)), y: Math.max(0, Math.min(1 - d.area.h, d.area.y + dy)) })
        else patch(d.id, { ...d.area, w: Math.max(0.05, Math.min(1 - d.area.x, d.area.w + dx)), h: Math.max(0.05, Math.min(1 - d.area.y, d.area.h + dy)) })
      }}
      onPointerUp={() => { dragRef.current = null }}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        {members.map((m, i) => {
          const a = areaOf(m, i)
          const c = AREA_COLOURS[i % AREA_COLOURS.length]
          return (
            <g key={m.id} data-testid="scene-area" data-cast={m.id}>
              <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={Math.min(a.w, a.h) * 0.12} ry={Math.min(a.w, a.h) * 0.12} fill={c} fillOpacity={m.id === sel ? 0.34 : 0.2} stroke={c} strokeWidth={0.004} strokeDasharray="0.012 0.008" vectorEffect="non-scaling-stroke" style={{ cursor: 'move' }}
                onPointerDown={(e) => { (e.currentTarget.ownerSVGElement!.parentElement as HTMLElement).setPointerCapture(e.pointerId); const p = point(e); dragRef.current = { id: m.id, kind: 'move', sx: p.x, sy: p.y, area: a }; useApp.setState({ sceneSelected: m.id }) }} />
              <text x={a.x + a.w / 2} y={a.y + a.h / 2} fill="#fff" fontSize={0.05} textAnchor="middle" style={{ pointerEvents: 'none' }}>{i + 1}</text>
              <rect x={a.x + a.w - 0.012} y={a.y + a.h - 0.02} width={0.024} height={0.04} fill={c} style={{ cursor: 'nwse-resize' }} data-testid="area-handle"
                onPointerDown={(e) => { (e.currentTarget.ownerSVGElement!.parentElement as HTMLElement).setPointerCapture(e.pointerId); const p = point(e); dragRef.current = { id: m.id, kind: 'resize', sx: p.x, sy: p.y, area: a } }} />
            </g>
          )
        })}
      </svg>
    </div>
    </div>
  )
}

function AddCharacter(p: { assets: Asset[]; onClose: () => void }) {
  const form = useApp((s) => s.form)
  const setForm = useApp((s) => s.setForm)
  const chars = p.assets.filter((a) => a.type === 'character')
  return (
    <Modal title="Add a character" onClose={p.onClose} actions={<Btn onClick={p.onClose}>Close</Btn>}>
      <div className="col" data-testid="add-character">
        {chars.length === 0 && <Empty title="No characters in the library yet">Create one in the Library, with its approved views, then add it here.</Empty>}
        {chars.map((a) => {
          const im = a.images.find((i) => i.role === 'face') ?? a.images[0]
          return (
            <button key={a.id} type="button" className="box row" style={{ padding: 8, gap: 10, textAlign: 'left' }} aria-label={`Add ${a.name}`} onClick={() => {
              const n = form.cast.members.length
              setForm({ cast: { ...form.cast, members: [...form.cast.members, { id: crypto.randomUUID(), assetId: a.id, assetVersion: a.version, name: a.name, outfitId: a.extras.outfitId, equipmentIds: a.extras.equipmentIds ?? [], action: '', area: defaultArea(n, n + 1) }] } })
              p.onClose()
            }}>
              {im ? <img src={libUrl(im.file)} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 4 }} /> : <div style={{ width: 44, height: 44 }} />}
              <div><strong>{a.name}</strong><div className="muted">{a.images.length} view{a.images.length === 1 ? '' : 's'}</div></div>
            </button>
          )
        })}
      </div>
    </Modal>
  )
}

export function Scenes() {
  const { form, setForm, doc, scene, runScene, stopScene, startFromPlate, fixCharacter, setPreset, ask, openDialog } = useApp()
  const assets = useAssets()
  const sel = useApp((s) => s.sceneSelected)
  const [adding, setAdding] = useState(false)
  const [passIdx, setPassIdx] = useState(0)
  const [request, setRequest] = useState(false)
  const [canvasOpen, setCanvasOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const addProjectReference = useApp((s) => s.addProjectReference)
  const config = useApp((s) => s.config)
  const members = form.cast.members
  const styleLocked = !!doc?.styleLocked
  const styleText = styleLocked ? doc!.style : form.fields.style
  const hasStyleRef = form.styleLock
  const plan = useMemo(
    () => planScenePasses({ members: members.map((m, i) => ({ ...m, area: m.area ?? defaultArea(i, members.length) })), mode: form.cast.mode, assets, background: form.fields.background, sceneSubject: form.fields.subject, hasStyleRef, extraRefs: [...form.styleRefs, ...form.refs].map((r) => ({ key: r, role: 'reference. Keep these details.', label: 'Reference', priority: 0 })) }),
    [members, form.cast.mode, assets, form.fields.background, form.fields.subject, hasStyleRef, form.refs, form.styleRefs]
  )
  const pass = plan[Math.min(passIdx, Math.max(0, plan.length - 1))]
  const selected = members.find((m) => m.id === sel) ?? members[0]
  const setMember = (id: string, p: Partial<CastMember>) => setForm({ cast: { ...form.cast, members: members.map((m) => (m.id === id ? { ...m, ...p } : m)) } })
  const move = (id: string, d: -1 | 1) => { const i = members.findIndex((m) => m.id === id), j = i + d; if (j < 0 || j >= members.length) return; const n = [...members];[n[i], n[j]] = [n[j], n[i]]; setForm({ cast: { ...form.cast, members: n } }) }
  const names = (ids: string[]) => ids.map((id) => assets.find((a) => a.id === id)?.name).filter(Boolean).join(', ')
  const estimate = useApp((s) => s.sceneEstimate)()
  const plates = assets.filter((a) => a.type === 'background')
  const noCanvas = !doc?.layers.length
  const generateReason = members.length === 0 ? 'Add at least one character first.' : noCanvas ? 'Choose a canvas first, so there is a picture to place characters in.' : scene.running ? 'A scene is running.' : undefined
  const prompt = pass ? assemblePassPrompt(pass, styleText, hasStyleRef) : ''
  const numbered = pass ? numberLines(pass.refs, hasStyleRef) : null

  return (
    <div className="body" style={{ flex: 1, minWidth: 0 }} data-testid="view-scenes">
      <section className="col" style={{ width: 340, flex: 'none', padding: 20, borderRight: '1px solid var(--border)', overflow: 'auto' }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Scene composer</h1>
        <div className="row">
          <Btn style={{ flex: 1 }} onClick={() => openDialog('loadSetup')}>Load setup</Btn>
          <Btn style={{ flex: 1 }} onClick={() => { useApp.setState({ saveOnly: null }); openDialog('saveSetup') }}>Save setup</Btn>
        </div>
        <div className="lab">Characters, back to front</div>
        {members.length === 0 && <div className="muted" data-testid="scene-empty">No characters yet. Add one from the library, then say what it is doing.</div>}
        {members.map((m, i) => {
          const outfit = assets.find((a) => a.id === m.outfitId)
          const on = m.id === selected?.id
          const st = scene.status[m.id] ?? scene.status.all
          return (
            <div key={m.id} className="box col" data-testid="scene-member" style={{ padding: '10px 12px', gap: 4, borderColor: AREA_COLOURS[i % AREA_COLOURS.length], borderWidth: on ? 2 : 1 }}>
              <button type="button" className="m" style={{ textAlign: 'left', padding: 0 }} onClick={() => useApp.setState({ sceneSelected: m.id })}>
                <strong>{i + 1}. {m.name}</strong>
                <div className="muted">{[outfit?.name, names(m.equipmentIds)].filter(Boolean).join(', ') || 'Default look'}</div>
                <div className="muted">{m.action || 'Add what they are doing'}</div>
              </button>
              {st && <div className={st.state === 'failed' ? 'err' : 'muted'} data-testid="pass-status" data-state={st.state}>{st.state === 'done' ? 'Done' : st.state === 'running' ? 'Generating…' : st.state === 'failed' ? `Failed: ${st.error}` : ''}</div>}
              {on && (
                <div className="col" style={{ gap: 6, marginTop: 4 }}>
                  <label className="lab" htmlFor={`act-${m.id}`}>Action</label>
                  <textarea id={`act-${m.id}`} value={m.action} style={{ height: 56 }} onChange={(e) => setMember(m.id, { action: e.target.value })} placeholder="Stands watch on the ridge." />
                  <select aria-label="Outfit" value={m.outfitId ?? ''} onChange={(e) => setMember(m.id, { outfitId: e.target.value || undefined })}>
                    <option value="">Default outfit</option>{assets.filter((a) => a.type === 'clothing').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    {assets.filter((a) => a.type === 'equipment').map((a) => (
                      <label key={a.id} className="row"><input type="checkbox" checked={m.equipmentIds.includes(a.id)} onChange={(e) => setMember(m.id, { equipmentIds: e.target.checked ? [...m.equipmentIds, a.id] : m.equipmentIds.filter((x) => x !== a.id) })} /> {a.name}</label>
                    ))}
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Btn small ariaLabel={`Move ${m.name} back`} disabledReason={i === 0 ? 'Already at the back.' : undefined} onClick={() => move(m.id, -1)}>↑ Back</Btn>
                    <Btn small ariaLabel={`Move ${m.name} forward`} disabledReason={i === members.length - 1 ? 'Already at the front.' : undefined} onClick={() => move(m.id, 1)}>↓ Front</Btn>
                    <Btn small disabledReason={noCanvas || scene.running ? 'There is no canvas yet, or a scene is running.' : undefined} title="Generate only this character again. Its earlier layer is hidden first" onClick={() => void runScene(m.id)}>Regenerate</Btn>
                    <Btn small disabledReason={noCanvas ? 'There is no canvas yet.' : undefined} title="Select this character and attach their references in the Editor, to fix a trait with a targeted inpaint" onClick={() => void fixCharacter(m.id)}>Fix with inpaint</Btn>
                  </div>
                </div>
              )}
            </div>
          )
        })}
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Btn style={{ flex: 1 }} onClick={() => setAdding(true)}>Add character</Btn>
          <Btn disabledReason={selected ? undefined : 'Select a character first.'} onClick={() => selected && setForm({ cast: { ...form.cast, members: [...members, { ...selected, id: crypto.randomUUID(), area: undefined }] } })}>Duplicate</Btn>
          <Btn disabledReason={selected ? undefined : 'Select a character first.'} onClick={async () => { if (selected && await ask(`Remove ${selected.name} from the scene?`, 'The character stays in the library. Layers already generated are not removed.', { confirmLabel: 'Remove', danger: true })) setForm({ cast: { ...form.cast, members: members.filter((m) => m.id !== selected.id) } }) }}>Remove</Btn>
        </div>
        <div className="lab" style={{ marginTop: 8 }}>Passes</div>
        <div className="row">
          <Btn style={{ flex: 1 }} on={form.cast.mode === 'per-character'} onClick={() => setForm({ cast: { ...form.cast, mode: 'per-character' } })}>One per character</Btn>
          <Btn style={{ flex: 1 }} on={form.cast.mode === 'combined'} title="One request for characters who touch or overlap" onClick={() => setForm({ cast: { ...form.cast, mode: 'combined' } })}>Combined</Btn>
        </div>
        <div className="muted" data-testid="pass-count">{members.length} character{members.length === 1 ? '' : 's'}, {plan.length} request{plan.length === 1 ? '' : 's'}.</div>
      </section>

      <main className="col" style={{ flex: 1, minWidth: 0, padding: 20, overflow: 'auto', gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="lab">Paint where each character goes</div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {doc && <span className="muted" data-testid="canvas-info">{doc.name} · {doc.width}×{doc.height}</span>}
            <Btn small onClick={() => setCanvasOpen(true)}>{noCanvas ? 'Choose canvas…' : 'Change canvas…'}</Btn>
            <Btn small disabledReason={noCanvas ? 'There is no canvas yet.' : undefined} onClick={() => openDialog('canvasSize')}>Canvas size…</Btn>
          </div>
        </div>
        {scene.running && noCanvas && <div className="muted" role="status">Generating the background…</div>}
        {noCanvas ? (
          <div className="box col" style={{ padding: 20, alignItems: 'flex-start' }} data-testid="scene-no-canvas">
            <strong>There is no canvas yet.</strong>
            <div className="muted">Generate a background, use a picture from this project, import one, or start from a library plate.</div>
            <Btn className="primary" onClick={() => setCanvasOpen(true)}>Generate, pick or import…</Btn>
            <div className="row" style={{ flexWrap: 'wrap' }}>{plates.map((p) => <Btn key={p.id} onClick={() => void startFromPlate(p.id)}>Use “{p.name}” as the canvas</Btn>)}</div>
          </div>
        ) : <AreaEditor />}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <label className="lab" htmlFor="sc-style">{styleLocked ? 'Style (locked)' : 'Style'}</label>
          {styleLocked && <Btn small onClick={async () => { if (await ask('Unlock the style?', 'Changing the style creates a new version. Earlier images keep the style they were made with.', { confirmLabel: 'Unlock' })) { useApp.getState().mutateDoc('Unlock style', (d) => { d.styleLocked = false }); setForm({ fields: { ...form.fields, style: doc!.style } }) } }}>Unlock</Btn>}
        </div>
        <textarea id="sc-style" readOnly={styleLocked} value={styleText} style={{ height: 56 }} onChange={(e) => setForm({ fields: { ...form.fields, style: e.target.value } })} />
        <label className="lab" htmlFor="sc-subject">Subject (the scene)</label>
        <textarea id="sc-subject" value={form.fields.subject} style={{ height: 64 }} onChange={(e) => setForm({ fields: { ...form.fields, subject: e.target.value } })} placeholder="Two travellers making camp, wary." />
        <label className="lab" htmlFor="sc-bg">Background</label>
        <textarea id="sc-bg" value={form.fields.background} style={{ height: 56 }} onChange={(e) => setForm({ fields: { ...form.fields, background: e.target.value } })} placeholder="Same as current" />
        <div className="row">
          <Btn on={form.preset === 'draft'} onClick={() => setPreset('draft')}>Draft preset</Btn>
          <Btn on={form.preset === 'edit'} onClick={() => setPreset('edit')}>Edit</Btn>
          <Btn on={form.preset === 'final'} onClick={() => setPreset('final')}>Final</Btn>
          <span style={{ marginLeft: 'auto' }} className="muted" data-testid="scene-estimate">Estimated {usd(estimate)} · model {config.models.find((m) => m.id === form.params.model)?.label.split(' ')[0]}</span>
          {scene.running ? <Btn onClick={() => void stopScene()}>Stop</Btn> : null}
          <Btn className="primary" id="generate-scene" disabledReason={generateReason} onClick={() => void runScene()}>Generate scene</Btn>
        </div>
      </main>

      <aside className="col" style={{ width: 380, flex: 'none', padding: 20, borderLeft: '1px solid var(--border)', overflow: 'auto', gap: 8 }} data-testid="scene-refs">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="lab" data-testid="pass-title">Pass {plan.length ? Math.min(passIdx, plan.length - 1) + 1 : 0} of {plan.length}: references {pass ? pass.refs.length + 1 + (hasStyleRef ? 1 : 0) : 0} of 16</div>
          <span className="row" style={{ gap: 4 }}>
            <Btn small ariaLabel="Previous pass" disabledReason={passIdx <= 0 ? 'First pass.' : undefined} onClick={() => setPassIdx((i) => i - 1)}>‹</Btn>
            <Btn small ariaLabel="Next pass" disabledReason={passIdx >= plan.length - 1 ? 'Last pass.' : undefined} onClick={() => setPassIdx((i) => i + 1)}>›</Btn>
          </span>
        </div>
        <div className="lab">Your references</div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {form.refs.map((r) => (
            <div key={r} className="box" data-testid="scene-ref-thumb" style={{ width: 60, height: 60, position: 'relative', overflow: 'hidden' }}>
              <img src={refUrl(r)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              <button type="button" aria-label="Remove reference" style={{ position: 'absolute', top: 0, right: 0, padding: '0 5px', borderRadius: 0 }} onClick={() => setForm({ refs: form.refs.filter((x) => x !== r) })}>×</button>
            </div>
          ))}
          <Btn small disabledReason={doc ? undefined : 'Choose a canvas first.'} onClick={() => setPicking(true)}>Add from project…</Btn>
        </div>
        {!pass && <div className="muted">Add characters to see the references each request will use.</div>}
        {pass && numbered && (
          <>
            <div className="box" style={{ padding: '8px 10px' }}>1. Current canvas (mask applies here)</div>
            {hasStyleRef && <div className="box" style={{ padding: '8px 10px' }}>2. Style reference</div>}
            {pass.refs.map((r, i) => <div key={r.key + i} className="box" data-testid="ref-line" style={{ padding: '8px 10px' }}>{numbered.numbers[i]}. {r.label}</div>)}
            {pass.dropped.length > 0 && <div className="warn" data-testid="dropped">Over the 16-image limit. Left out: {pass.dropped.map((d) => d.label).join(', ')}.</div>}
            <div className="lab" style={{ marginTop: 8 }}>Assembled prompt</div>
            <pre className="details" data-testid="assembled-prompt" style={{ maxHeight: 300 }}>{prompt}</pre>
            <Btn onClick={() => setRequest(true)}>View full request</Btn>
          </>
        )}
      </aside>
      {canvasOpen && <CanvasDialog onClose={() => setCanvasOpen(false)} />}
      {picking && <ProjectImagePicker title="Add a reference from this project" verb="Add" onClose={() => setPicking(false)} onPick={(i) => void addProjectReference(i)} />}
      {adding && <AddCharacter assets={assets} onClose={() => setAdding(false)} />}
      {request && pass && (
        <Modal title="Full request" wide onClose={() => setRequest(false)} actions={<Btn className="primary" onClick={() => setRequest(false)}>Close</Btn>}>
          <pre className="details" data-testid="full-request" style={{ maxHeight: 420 }}>{JSON.stringify({
            endpoint: 'POST /v1/images/edits', model: form.params.model, quality: form.params.quality, complexity: form.params.complexity,
            images: [{ n: 1, role: 'base canvas', mask: 'the character area' }, ...(hasStyleRef ? [{ n: 2, role: 'style reference' }] : []), ...pass.refs.map((r, i) => ({ n: numbered!.numbers[i], role: r.role, source: r.key, asset: r.assetId, version: r.assetVersion }))],
            prompt
          }, null, 2)}</pre>
        </Modal>
      )}
    </div>
  )
}
