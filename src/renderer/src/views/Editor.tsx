import { useState } from 'react'
import { ProjectImagePicker } from '../components/ProjectImages'
import { CanvasView } from '../components/CanvasView'
import { CompareView } from '../components/Compare'
import { restore } from '../engine/restore'
import { SavedMenu } from '../components/SetupDialogs'
import { useImg } from '../engine/images'
import { SizeFields } from '../components/SizeFields'
import { Btn, CollapseButton, CollapsedBar, NumberField, Splitter, useCollapsed, useNow } from '../components/ui'
import { placeOriginal } from '@core/outpaint'
import { selection, useSelectionVersion } from '../engine/selection'
import { markup } from '../engine/markup'
import { usd } from '../components/format'
import { layersTopFirst, outpaintSummary, useApp, type JobView } from '../store'
import { useTools, type Tool } from '../tools'
import { api, fileUrl, refUrl } from '../api'
import type { PresetName } from '@core/types'

const TOOLS: { id: Tool; label: string; cmd?: string; shortcut?: string }[] = [
  { id: 'brush', label: 'Brush', shortcut: 'B' },
  { id: 'eraser', label: 'Erase', shortcut: 'E' },
  { id: 'move', label: 'Move', shortcut: 'V' },
  { id: 'rect', label: 'Rect', shortcut: 'R' },
  { id: 'lasso', label: 'Lasso', shortcut: 'L' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'fill', label: 'Fill', shortcut: 'F' },
  { id: 'markup', label: 'Markup' },
  { id: 'restore', label: 'Restore' }
]

function ToolStrip() {
  const t = useTools()
  const { tool, setTool, brushSize, feather, setBrushSize, setFeather } = t
  const width = useApp((s) => s.appState?.panels.tools ?? 108)
  const doc = useApp((s) => s.doc)
  const setForm = useApp((s) => s.setForm)
  const mode = useApp((s) => s.form.mode)
  useSelectionVersion()
  const hasImage = !!doc?.layers.length
  const noSel = selection.isEmpty()
  const [collapsedTools] = useCollapsed('tools')
  const pick = (id: Tool) => {
    setTool(id)
    if (id === 'markup') setForm({ mode: 'markup' })
    else if (mode === 'markup' && id !== 'move') setForm({ mode: 'inpaint' })
    else if (SELECTING.includes(id) && mode !== 'inpaint' && mode !== 'markup') setForm({ mode: 'inpaint' })
  }
  if (collapsedTools) return <CollapsedBar panel="tools" label="Tools" side="left" />
  return (
    <div className="tools" style={{ width }} aria-label="Tools">
      <CollapseButton panel="tools" label="Tools" side="left" />
      {TOOLS.map((x) => (
        <Btn key={x.id} on={tool === x.id} title={x.label} shortcut={x.shortcut} onClick={() => pick(x.id)}
          disabledReason={x.id === 'move' || hasImage ? undefined : 'Open or generate an image first.'}>
          {x.label}
        </Btn>
      ))}
      <div className="lab" style={{ marginTop: 8 }}>Size {brushSize}</div>
      <input type="range" aria-label="Brush size" min={1} max={500} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} />
      <NumberField label="Brush size value" value={brushSize} min={1} max={500} onCommit={setBrushSize} />
      <div className="lab">Feather {feather}</div>
      <input type="range" aria-label="Feather" min={0} max={200} value={feather} onChange={(e) => setFeather(Number(e.target.value))} />
      <div className="lab">Tint {Math.round(t.overlayOpacity * 100)}%</div>
      <input type="range" aria-label="Overlay opacity" min={10} max={90} value={Math.round(t.overlayOpacity * 100)} onChange={(e) => t.set({ overlayOpacity: Number(e.target.value) / 100 })} />
      {tool === 'fill' && (<><div className="lab">Tolerance {t.tolerance}</div><input type="range" aria-label="Fill tolerance" min={0} max={128} value={t.tolerance} onChange={(e) => t.set({ tolerance: Number(e.target.value) })} /></>)}
      {tool === 'markup' && (
        <>
          <div className="lab">Markup</div>
          {(['pen', 'circle', 'arrow'] as const).map((k) => <Btn key={k} small on={t.markupKind === k} onClick={() => t.set({ markupKind: k })}>{k[0].toUpperCase() + k.slice(1)}</Btn>)}
          <Btn small disabledReason={markup.isEmpty() ? 'There is no markup to clear.' : undefined} onClick={() => markup.clear()}>Clear markup</Btn>
        </>
      )}
      <div className="lab">Grow by {t.growBy}px</div>
      <input type="range" aria-label="Grow or shrink amount" min={1} max={100} value={t.growBy} onChange={(e) => t.set({ growBy: Number(e.target.value) })} />
      <div className="row" style={{ gap: 4 }}>
        <Btn small disabledReason={noSel ? 'There is no selection.' : undefined} title="Grow the selection" onClick={() => selection.grow(t.growBy)}>Grow</Btn>
        <Btn small disabledReason={noSel ? 'There is no selection.' : undefined} title="Shrink the selection" onClick={() => selection.grow(-t.growBy)}>Shrink</Btn>
      </div>
      <Btn disabledReason={hasImage ? undefined : 'Open or generate an image first.'} title="Invert selection" shortcut="Ctrl+Shift+I" onClick={() => selection.invert()}>Invert</Btn>
      <Btn disabledReason={noSel ? 'There is no selection to clear.' : undefined} title="Clear selection" onClick={() => selection.clear()}>Clear</Btn>
    </div>
  )
}

const SELECTING: Tool[] = ['brush', 'eraser', 'rect', 'lasso', 'polygon', 'fill']

function StatusBar() {
  const { doc, zoom, spendToday, projectSpent, setZoom, fitView } = useApp()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  useSelectionVersion()
  const sb = selection.bounds()
  const commit = () => {
    const n = Number(text.replace('%', ''))
    if (n > 0) setZoom(n / 100)
    setEditing(false)
  }
  return (
    <div className="statusbar" data-testid="statusbar">
      <span data-testid="image-size">{doc ? `${doc.width} × ${doc.height}` : 'No image'}</span>
      <span data-testid="selection-size">{sb ? `Selection ${sb.w} × ${sb.h}` : 'Selection: none'}</span>
      <span style={{ marginLeft: 'auto' }} />
      <button type="button" className="m" aria-label="Zoom out" title="Zoom out" onClick={() => setZoom(zoom / 1.25)}>−</button>
      {editing ? (
        <input aria-label="Zoom percent" autoFocus style={{ width: 64 }} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false) }} />
      ) : (
        <span role="button" tabIndex={0} data-testid="zoom" title="Click to type a zoom level" style={{ cursor: 'text', minWidth: 44, textAlign: 'center' }}
          onClick={() => { setText(String(Math.round(zoom * 100))); setEditing(true) }}
          onKeyDown={(e) => e.key === 'Enter' && (setText(String(Math.round(zoom * 100))), setEditing(true))}>
          {Math.round(zoom * 100)}%
        </span>
      )}
      <button type="button" className="m" aria-label="Zoom in" title="Zoom in" onClick={() => setZoom(zoom * 1.25)}>+</button>
      <button type="button" className="m" title="Fit to window (2)" onClick={fitView}>Fit</button>
      <button type="button" className="m" title="Zoom to 100% (1)" onClick={() => setZoom(1)}>100%</button>
      <span data-testid="spend-today">Today {usd(spendToday)}</span>
      <button type="button" className="linklike" data-testid="spend-project" title="Everything this project has cost. Click for each step." onClick={() => useApp.getState().setView('costs')}>Project {usd(projectSpent)}</button>
    </div>
  )
}

function Thumb({ rel }: { rel?: string }) {
  const img = useImg(rel)
  return img ? <img src={fileUrl(rel!)} alt="" /> : <img alt="" />
}

function HistoryStrip() {
  const { jobs, doc, reopenResult, setCompare, setView } = useApp()
  const list = Object.values(jobs).filter((j) => j.documentId === doc?.id).sort((a, b) => a.createdAt - b.createdAt)
  const h = useApp((s) => s.appState?.panels.history ?? 96)
  const versions = list.filter((j) => j.status === 'done' && j.files.length).length
  return (
    <div className="histbar" style={{ minHeight: h }} data-testid="history-strip">
      {list.length === 0 && <span className="muted" style={{ alignSelf: 'center' }}>Every generation for this image appears here, kept even if you discard it.</span>}
      {list.map((j, i) => (
        <button type="button" key={j.id} className={`thumb${j.accepted ? ' sel' : ''}`} data-gen={j.id}
          title={`${j.prompt || 'No prompt yet'}\n${j.accepted ? 'Click to open it in History.' : j.status === 'done' ? 'Click to reopen this result.' : ''}`}
          onClick={() => { if (j.accepted || j.status !== 'done') { useApp.setState({ focusGen: j.id }); setView('history') } else reopenResult(j.id) }}>
          <Thumb rel={j.files[0]} />
          <span>v{i + 1} {j.mode}</span>
          <span className="muted">{j.status === 'done' ? (j.accepted ? 'accepted' : j.discarded ? 'discarded' : 'ready') : j.status}</span>
        </button>
      ))}
      <Btn style={{ marginLeft: 'auto', alignSelf: 'center' }} disabledReason={versions || doc?.layers.length ? undefined : 'There is nothing to compare yet.'} title="Compare two versions" onClick={() => setCompare({ open: true, a: 'original', b: 'current' })}>Compare</Btn>
    </div>
  )
}

function LayersPanel() {
  const { doc, selectedLayer, mutateDoc } = useApp()
  const width = useApp((s) => s.appState?.panels.layers ?? 180)
  const [renaming, setRenaming] = useState<string | null>(null)
  const sel = doc?.layers.find((l) => l.id === selectedLayer)
  const setSel = (id: string) => useApp.setState({ selectedLayer: id })
  const [collapsed] = useCollapsed('layers')
  if (collapsed) return <CollapsedBar panel="layers" label="Layers" side="right" />
  return (
    <div className="panel" style={{ width }} aria-label="Layers">
      <CollapseButton panel="layers" label="Layers" side="right" />
      <Splitter panel="layers" min={140} max={360} />
      <div className="lab">Layers</div>
      {!doc?.layers.length && <div className="muted">Layers appear here when you accept a result.</div>}
      {doc && layersTopFirst(doc.layers).map((l) => (
        <div key={l.id} role="button" tabIndex={0} className={`layer${l.id === selectedLayer ? ' sel' : ''}${l.visible ? '' : ' hidden'}`}
          onClick={() => setSel(l.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSel(l.id)}
          onDoubleClick={() => setRenaming(l.id)}>
          {renaming === l.id ? (
            <input autoFocus defaultValue={l.name} aria-label="Layer name" style={{ width: '100%' }}
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => { const n = e.target.value.trim(); setRenaming(null); if (n && n !== l.name) mutateDoc('Rename layer', (d) => { d.layers.find((x) => x.id === l.id)!.name = n }) }}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null) }} />
          ) : (
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.name}</span>
          )}
        </div>
      ))}
      <div className="lab">Opacity {Math.round((sel?.opacity ?? 1) * 100)}%</div>
      <input type="range" aria-label="Layer opacity" min={0} max={100} disabled={!sel} value={Math.round((sel?.opacity ?? 1) * 100)}
        onChange={(e) => sel && mutateDoc('Layer opacity', (d) => { d.layers.find((x) => x.id === sel.id)!.opacity = Number(e.target.value) / 100 })} />
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <Btn small disabledReason={sel ? undefined : 'Select a layer first.'} onClick={() => sel && mutateDoc(sel.visible ? 'Hide layer' : 'Show layer', (d) => { const l = d.layers.find((x) => x.id === sel.id)!; l.visible = !l.visible })}>{sel && !sel.visible ? 'Show' : 'Hide'}</Btn>
        <Btn small disabledReason={sel ? undefined : 'Select a layer first.'} onClick={() => sel && mutateDoc('Duplicate layer', (d) => { const i = d.layers.findIndex((x) => x.id === sel.id); d.layers.splice(i + 1, 0, { ...d.layers[i], id: crypto.randomUUID(), name: `${d.layers[i].name} copy` }) })}>Copy</Btn>
        <Btn small disabledReason={sel ? (doc!.layers.indexOf(sel) > 0 ? undefined : 'There is no layer below to merge into.') : 'Select a layer first.'} title="Merge into the layer below" onClick={() => void useApp.getState().mergeDown()}>Merge</Btn>
        <Btn small className="danger" disabledReason={sel ? undefined : 'Select a layer first.'} onClick={() => sel && mutateDoc('Delete layer', (d) => { d.layers = d.layers.filter((x) => x.id !== sel.id) })}>Delete</Btn>
        <Btn small disabledReason={sel && doc!.layers.indexOf(sel) < doc!.layers.length - 1 ? undefined : 'Already on top.'} onClick={() => sel && mutateDoc('Raise layer', (d) => { const i = d.layers.findIndex((x) => x.id === sel.id); const [l] = d.layers.splice(i, 1); d.layers.splice(i + 1, 0, l) })}>Up</Btn>
        <Btn small disabledReason={sel && doc!.layers.indexOf(sel) > 0 ? undefined : 'Already at the bottom.'} onClick={() => sel && mutateDoc('Lower layer', (d) => { const i = d.layers.findIndex((x) => x.id === sel.id); const [l] = d.layers.splice(i, 1); d.layers.splice(i - 1, 0, l) })}>Down</Btn>
      </div>
    </div>
  )
}

function JobsBar() {
  const jobs = useApp((s) => s.jobs)
  const doc = useApp((s) => s.doc)
  const cancel = useApp((s) => s.cancelJob)
  const now = useNow()
  const active = Object.values(jobs).filter((j) => j.status === 'queued' || j.status === 'running')
  if (!active.length) return null
  return (
    <div className="box busybar col" data-testid="jobs-bar" style={{ gap: 4 }}>
      {active.map((j: JobView) => {
        const secs = j.status === 'running' ? Math.round((j.elapsedMs + (now - j.receivedAt)) / 1000) : 0
        return (
          <div className="row" key={j.id}>
            {j.partial && <img alt="Partial preview" src={j.partial} style={{ height: 28, borderRadius: 3 }} />}
            <span>{j.status === 'running' ? `Generating… ${secs}s` : `Queued (${j.queuePosition})`}{j.documentId !== doc?.id ? ' in another image' : ''}</span>
            <Btn small onClick={() => void cancel(j.id)} title={j.status === 'running' ? 'Cancel (the request may still be billed)' : 'Remove from queue'}>{j.status === 'running' ? 'Cancel' : 'Remove'}</Btn>
          </div>
        )
      })}
    </div>
  )
}

function ResultBar() {
  const { result, jobs, accept, retry, discard, stepResult, setBefore } = useApp()
  if (!result) return null
  const g = jobs[result.genId]
  const n = g?.files.length ?? 1
  return (
    <div className="box resultbar" data-testid="result-bar" role="toolbar" aria-label="Result">
      <Btn ariaLabel="Previous result" title="Previous result" shortcut="Left" onClick={() => stepResult(-1)} disabledReason={n > 1 ? undefined : 'There is only one result.'}>&lt;</Btn>
      <span data-testid="result-count" style={{ whiteSpace: 'nowrap' }}>{result.index + 1} of {n}</span>
      <Btn ariaLabel="Next result" title="Next result" shortcut="Right" onClick={() => stepResult(1)} disabledReason={n > 1 ? undefined : 'There is only one result.'}>&gt;</Btn>
      <Btn className="on" title="Accept" shortcut="Enter" onClick={() => void accept()}>Accept</Btn>
      <Btn title="Retry with the same settings" onClick={() => void retry()}>Retry</Btn>
      <Btn title="Close the preview. The result stays in History" shortcut="Esc" onClick={discard}>Discard</Btn>
      <button type="button" title="Hold to see the image before this result (\)" onPointerDown={() => setBefore(true)} onPointerUp={() => setBefore(false)} onPointerLeave={() => setBefore(false)}>Before</button>
    </div>
  )
}

const MODES: { id: 'inpaint' | 'outpaint' | 'edit' | 'new'; label: string }[] = [
  { id: 'inpaint', label: 'Inpaint' },
  { id: 'outpaint', label: 'Outpaint' },
  { id: 'edit', label: 'Edit' },
  { id: 'new', label: 'New' }
]

function Field(p: { label: string; id: string; value: string; onChange: (v: string) => void; readOnly?: boolean; height: number; placeholder?: string; extra?: React.ReactNode; part: 'style' | 'subject' | 'background' }) {
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <label htmlFor={p.id} className="lab">{p.label}</label>
        <div className="row" style={{ gap: 5 }}>
          <SavedMenu part={p.part} text={p.value} locked={p.readOnly} />
          {p.extra}
        </div>
      </div>
      <textarea id={p.id} readOnly={p.readOnly} value={p.value} placeholder={p.placeholder} spellCheck style={{ height: p.height }} onChange={(e) => p.onChange(e.target.value)} />
    </>
  )
}

function RefsField() {
  const { form, setForm, toast } = useApp()
  const total = form.refs.length + form.styleRefs.length
  const [picking, setPicking] = useState(false)
  const addProjectReference = useApp((s) => s.addProjectReference)
  const add = async () => {
    const paths = await api.invoke('lib:pick', { multiple: true })
    const next = [...form.refs]
    for (const path of paths) { const r = await api.invoke('ref:add', { name: path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''), path }); next.push(`p:${r.rel}`) }
    if (paths.length) setForm({ refs: next })
  }
  const drop = async (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation()
    const next = [...form.refs]
    for (const f of [...e.dataTransfer.files].filter((x) => x.type.startsWith('image/'))) { const r = await api.invoke('ref:add', { name: f.name.replace(/\.[^.]+$/, ''), data: await f.arrayBuffer() }); next.push(`p:${r.rel}`) }
    setForm({ refs: next })
  }
  return (
    <div className="col" data-testid="refs-field" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <div className="lab" title="Reference images are sent with every request. At most 16 images per request, so extra views are dropped first.">References {total} of 16</div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {[...form.styleRefs.map((r) => ({ r, style: true })), ...form.refs.map((r) => ({ r, style: false }))].map(({ r, style }) => (
          <div key={r} className="box" style={{ width: 60, height: 60, position: 'relative', overflow: 'hidden' }} title={style ? 'Style reference' : 'Reference'} data-testid="ref-thumb">
            <img src={refUrl(r)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            <button type="button" aria-label="Remove reference" style={{ position: 'absolute', top: 0, right: 0, padding: '0 5px', borderRadius: 0 }} onClick={() => setForm(style ? { styleRefs: form.styleRefs.filter((x) => x !== r) } : { refs: form.refs.filter((x) => x !== r) })}>×</button>
          </div>
        ))}
        <Btn ariaLabel="Add reference" title="Add reference images (or drop them here)" style={{ width: 60, height: 60, fontSize: 22 }} disabledReason={total >= 16 ? 'The limit is 16 images per request.' : undefined} onClick={() => void add().catch((e) => toast({ kind: 'error', text: String((e as Error).message) }))}>+</Btn>
      </div>
      <div><Btn small disabledReason={total >= 16 ? 'The limit is 16 images per request.' : undefined} onClick={() => setPicking(true)}>From project…</Btn></div>
      {picking && <ProjectImagePicker title="Add a reference from this project" verb="Add" onClose={() => setPicking(false)} onPick={(i) => void addProjectReference(i)} />}
      {form.cast.members.length > 0 && <div className="muted" data-testid="cast-summary">Cast: {form.cast.members.map((m) => m.name).join(', ')}</div>}
    </div>
  )
}

function OutpaintFields() {
  const { doc, form, setForm } = useApp()
  if (!doc) return null
  const x = form.expand
  const sum = outpaintSummary(doc, form)
  const set = (p: Partial<typeof x>) => setForm({ expand: { ...x, ...p } })
  const ratio = (r: number) => {
    // smallest target with this ratio that still contains the image
    let w = doc.width, h = Math.round(w / r)
    if (h < doc.height) { h = doc.height; w = Math.round(h * r) }
    set({ w, h, custom: undefined })
  }
  const anchorBtn = (label: string, on: boolean, fn: () => void) => <Btn key={label} small on={on} style={{ flex: 1 }} onClick={fn}>{label}</Btn>
  return (
    <div className="col" data-testid="outpaint-fields">
      <div className="lab">Target size</div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <label className="lab" htmlFor="ex-w">W</label><NumberField id="ex-w" label="Target width" value={x.w} min={doc.width} max={16384} step={16} onCommit={(w) => set({ w })} />
        <label className="lab" htmlFor="ex-h">H</label><NumberField id="ex-h" label="Target height" value={x.h} min={doc.height} max={16384} step={16} onCommit={(h) => set({ h })} />
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <select aria-label="Target ratio" value="" onChange={(e) => { if (e.target.value) ratio(Number(e.target.value)) }}>
          <option value="">Ratio…</option><option value={16 / 9}>16:9</option><option value={4 / 3}>4:3</option><option value={3 / 2}>3:2</option><option value={1}>1:1</option><option value={9 / 16}>9:16</option><option value={21 / 9}>21:9</option>
        </select>
        <Btn small title="Use the current image size" onClick={() => set({ w: doc.width, h: doc.height, custom: undefined })}>Reset</Btn>
      </div>
      <div className="lab">Anchor original</div>
      <div className="row">
        {anchorBtn('Left', !x.custom && x.ax === 'left', () => set({ ax: 'left', custom: undefined }))}
        {anchorBtn('Centre', !x.custom && x.ax === 'center', () => set({ ax: 'center', custom: undefined }))}
        {anchorBtn('Right', !x.custom && x.ax === 'right', () => set({ ax: 'right', custom: undefined }))}
      </div>
      <div className="row">
        {anchorBtn('Top', !x.custom && x.ay === 'top', () => set({ ay: 'top', custom: undefined }))}
        {anchorBtn('Middle', !x.custom && x.ay === 'middle', () => set({ ay: 'middle', custom: undefined }))}
        {anchorBtn('Bottom', !x.custom && x.ay === 'bottom', () => set({ ay: 'bottom', custom: undefined }))}
        {anchorBtn('Custom', !!x.custom, () => set({ custom: x.custom ?? placeOriginal(doc.width, doc.height, x) }))}
      </div>
      {x.custom && <div className="muted" style={{ fontSize: 12 }}>Drag the original on the canvas with the Move tool to place it.</div>}
      {sum && <div className="muted" data-testid="passes">{sum.text}</div>}
      {sum && sum.plan.sides.length > 0 && (
        <div className="col" data-testid="side-prompts">
          <div className="lab">What goes in each new edge (optional)</div>
          {sum.plan.sides.map((side) => (
            <input key={side} aria-label={`New ${side} edge`} data-testid={`side-${side}`} value={form.sidePrompts[side] ?? ''} maxLength={300}
              placeholder={{ top: 'Top: for example, more red sky', bottom: 'Bottom: for example, their legs and the ground', left: 'Left: for example, more of the battlefield', right: 'Right: for example, more of the battlefield' }[side]}
              onChange={(e) => setForm({ sidePrompts: { ...form.sidePrompts, [side]: e.target.value } })} />
          ))}
          <div className="muted" style={{ fontSize: 12 }}>Each edge is filled in its own pass with its own text. Existing people and objects are not repeated.</div>
        </div>
      )}
    </div>
  )
}

function PromptPanel() {
  const s = useApp()
  const { doc, form, setFields, setForm, setPreset, result } = s
  const width = s.appState?.panels.right ?? 320
  const locked = !!doc?.styleLocked
  const detail = s.estimateDetail()
  const est = detail.total
  useSelectionVersion()
  const blocker = form.mode === 'inpaint' || form.mode === 'markup' || form.mode === 'outpaint' ? s.inpaintBlocker() : ''
  const busyReason = !doc ? 'Open or create an image first.' : result ? 'Accept, retry or discard the current result first.' : blocker ? blocker : form.mode === 'new' && !form.fields.subject.trim() && !form.fields.style.trim() ? 'Describe the image in Subject first.' : form.mode === 'edit' && !form.fields.subject.trim() && !form.fields.background.trim() ? 'Describe the change in Subject or Background first.' : undefined
  const [collapsedRight] = useCollapsed('right')
  const modeReason = (m: string) => (m === 'new' ? undefined : doc?.layers.length ? undefined : `${m === 'edit' ? 'Edit' : m === 'outpaint' ? 'Outpaint' : 'Inpaint'} needs an image on the canvas. Open one or generate one first.`)
  if (collapsedRight) return <CollapsedBar panel="right" label="Prompt" side="right" />
  return (
    <aside className="panel right split" style={{ width }} aria-label="Prompt">
      <CollapseButton panel="right" label="Prompt" side="right" />
      <Splitter panel="right" min={260} max={520} />
      <div className="panel-body">
      <div className="row">
        {MODES.map((m) => (
          <Btn key={m.id} on={form.mode === m.id || (m.id === 'inpaint' && form.mode === 'markup')} style={{ flex: 1 }} disabledReason={modeReason(m.id)} onClick={() => { setForm({ mode: m.id, ...(m.id === 'outpaint' && doc && form.expand.w < doc.width ? { expand: { ...form.expand, w: Math.round(doc.width * 1.5 / 16) * 16, h: doc.height } } : {}) }); if (m.id === 'inpaint' && useTools.getState().tool === 'markup') useTools.getState().setTool('brush') }}>{m.label}</Btn>
        ))}
      </div>
      {form.mode === 'edit' && !result && <div className="muted" role="status" style={{ fontSize: 12 }} data-testid="edit-hint">Describe the change in plain words. The whole image is sent, and the result is aligned to the original. Use the Keep chips to protect things.</div>}
      {(form.mode === 'inpaint' || form.mode === 'markup' || form.mode === 'outpaint') && blocker && !result && (
        <div className="muted" data-testid="inpaint-hint" role="status" style={{ fontSize: 12 }}>{blocker}</div>
      )}
      <div className="row">
        <Btn style={{ flex: 1 }} title="Load setup" shortcut="Ctrl+Shift+O" onClick={() => s.openDialog('loadSetup')}>Load setup</Btn>
        <Btn style={{ flex: 1 }} title="Save setup" shortcut="Ctrl+Shift+S" onClick={() => { useApp.setState({ saveOnly: null }); s.openDialog('saveSetup') }}>Save setup</Btn>
      </div>
      <Field part="style" label={locked ? 'Style (locked)' : 'Style'} id="f-style" value={locked ? doc!.style : form.fields.style} readOnly={locked} height={52}
        onChange={(v) => setFields({ style: v })} placeholder="e.g. gritty painterly, muted earth tones"
        extra={locked && <Btn small title="Unlock the style. This creates a new style version" onClick={async () => {
          const ok = await s.ask('Unlock the style?', 'Changing the style creates a new version. Earlier images keep the style they were made with.', { confirmLabel: 'Unlock' })
          if (!ok) return
          s.mutateDoc('Unlock style', (d) => { d.styleLocked = false })
          setFields({ style: doc!.style })
        }}>Unlock</Btn>} />
      <Field part="subject" label={form.mode === 'outpaint' ? 'Subject (optional)' : 'Subject'} id="f-subject" value={form.fields.subject} height={80} onChange={(v) => setFields({ subject: v })} placeholder={form.mode === 'outpaint' ? 'Nothing new' : doc?.layers.length ? 'Keep the current subject' : 'What is in the image'} />
      <Field part="background" label="Background" id="f-bg" value={form.fields.background} height={48} onChange={(v) => setFields({ background: v })} placeholder={doc?.layers.length ? 'Same as current' : 'Let the model choose'} />
      {form.mode === 'new' && (
        <>
          <div className="lab">Size</div>
          <SizeFields width={form.width} height={form.height} onChange={(w, h) => setForm({ width: w, height: h })} ratioLock={form.ratioLock} onRatioLock={(b) => setForm({ ratioLock: b })} dpi={doc?.dpi}
            onDpi={(d) => doc && s.mutateDoc('DPI', (x) => { x.dpi = d })} />
        </>
      )}
      {form.mode === 'outpaint' && doc && <OutpaintFields />}
      <div className="lab">Keep unchanged</div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {['Face', 'Pose', 'Lighting', 'Background', 'Text'].map((k) => (
          <button key={k} type="button" className={form.keeps.includes(k) ? 'on' : ''} aria-pressed={form.keeps.includes(k)}
            onClick={() => setForm({ keeps: form.keeps.includes(k) ? form.keeps.filter((x) => x !== k) : [...form.keeps, k] })}>{k}</button>
        ))}
      </div>
      <RefsField />
      <div className="row">
        {(['draft', 'edit', 'final'] as PresetName[]).map((p) => (
          <Btn key={p} style={{ flex: 1 }} on={form.preset === p} onClick={() => setPreset(p)}>{p[0].toUpperCase() + p.slice(1)}</Btn>
        ))}
      </div>
      <div className="row" title="Several variants are generated together and compared side by side">
        <span className="lab">Variants</span>
        <Btn small ariaLabel="Fewer variants" disabledReason={form.params.n <= 1 ? 'At least one variant.' : undefined} onClick={() => s.setParams({ n: form.params.n - 1 })}>−</Btn>
        <span data-testid="variants" style={{ minWidth: 18, textAlign: 'center' }}>{form.params.n}</span>
        <Btn small ariaLabel="More variants" disabledReason={form.params.n >= 4 ? 'Use Advanced settings for more than 4.' : undefined} onClick={() => s.setParams({ n: form.params.n + 1 })}>+</Btn>
      </div>
      <Btn onClick={() => s.openDialog('advanced')}>Advanced settings</Btn>
      </div>
      <div className="panel-foot col">
        <div className="muted" data-testid="estimate" title={`Predicted before sending, from the size the API will be asked for.\nImage output ${usd(detail.output)} (about ${Math.round(detail.outputTokens).toLocaleString()} tokens)\nText input ${usd(detail.textInput)}\nImage input ${usd(detail.imageInput)}\n${detail.learned ? 'The output rate was learned from your earlier images.' : 'The output rate is a built-in guess until a few real images have been made.'}`}>
          Estimated cost: {usd(est)}{form.params.n > 1 ? ` for ${form.params.n} images` : ''}
          <span data-testid="estimate-detail" style={{ display: 'block', fontSize: 11 }}>output {usd(detail.output)} · input {usd(detail.textInput + detail.imageInput)}{detail.learned ? '' : ' · rough'}</span>
        </div>
        <Btn className="primary" id="generate" style={{ padding: 11 }} disabledReason={busyReason} shortcut="Ctrl+Enter" onClick={() => void s.run()}>{form.mode === 'outpaint' ? 'Expand' : 'Generate'} (Ctrl+Enter)</Btn>
      </div>
    </aside>
  )
}

export function Editor() {
  const doc = useApp((s) => s.doc)
  const hidden = useApp((s) => s.panelsHidden)
  return (
    <div className={`body${hidden ? ' hidden-panels' : ''}`} style={{ flex: 1, minWidth: 0 }}>
      <ToolStrip />
      <main className="center">
        <div style={{ position: 'relative', flex: 1, display: 'flex', minHeight: 0 }}>
          <div style={{ flex: 1, display: 'flex', position: 'relative', minWidth: 0 }}>
            <CanvasView />
            <CompareView />
            <JobsBar />
            <ResultBar />
          </div>
        </div>
        <StatusBar />
        <HistoryStrip />
      </main>
      {doc && <LayersPanel />}
      <PromptPanel />
    </div>
  )
}
