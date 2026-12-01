import { useEffect, useMemo, useRef, useState } from 'react'
import { ASSET_TYPES, SLOTS, TYPE_LABEL, TYPE_SINGULAR, slotsFor, viewsFilled, viewsLabel, type Asset, type AssetType } from '@core/library'
import { api, errorInfo, libUrl } from '../api'
import { CropPicker, type CropRect } from '../components/CropPicker'
import { bumpSetups, useAssets } from '../components/SetupDialogs'
import { Btn, Empty, Modal } from '../components/ui'
import { usd } from '../components/format'
import { selection } from '../engine/selection'
import { useApp } from '../store'

const primaryImage = (a: Asset) => a.images.find((i) => i.role === SLOTS[a.type][0].role) ?? a.images[0]

function Viewer(p: { src: string; title: string; onClose: () => void }) {
  return (
    <Modal title={p.title} wide onClose={p.onClose} actions={<Btn className="primary" onClick={p.onClose}>Close</Btn>}>
      <div style={{ textAlign: 'center' }}><img src={p.src} alt={p.title} data-testid="full-image" style={{ maxWidth: '100%', maxHeight: '68vh' }} /></div>
    </Modal>
  )
}

/** Crop a view out of any image (A1). */
function CropDialog(p: { src: string; rel: string; source: 'library' | 'project'; asset: Asset; role: string; label: string; onClose: () => void }) {
  const [rect, setRect] = useState<CropRect | null>(null)
  const toast = useApp((s) => s.toast)
  const apply = async () => {
    try { await api.invoke('lib:image:fromFile', { assetId: p.asset.id, role: p.role, label: p.label, source: p.source, rel: p.rel, crop: rect! }); bumpSetups(); p.onClose() }
    catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
  }
  return (
    <Modal title={`Crop ${p.label}`} wide onClose={p.onClose} actions={<><Btn onClick={p.onClose}>Cancel</Btn><Btn className="primary" disabledReason={rect ? undefined : 'Drag a rectangle on the image first.'} onClick={() => void apply()}>Use this crop</Btn></>}>
      <div className="muted">Drag on the image to choose the area for this view.</div>
      <CropPicker src={p.src} value={rect} onChange={setRect} label="Image to crop" />
    </Modal>
  )
}

/** Turnaround and expression sheets: generate one image, then crop and approve each view into its slot. */
function SheetDialog(p: { asset: Asset; kind: 'turnaround' | 'expressions'; onClose: () => void }) {
  const [sheet, setSheet] = useState<Awaited<ReturnType<typeof api.invoke<'asset:sheet'>>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(0)
  const [rects, setRects] = useState<CropRect[]>([])
  const [done, setDone] = useState<Record<number, boolean>>({})
  const toast = useApp((s) => s.toast)
  const run = async () => {
    setBusy(true)
    try {
      const r = await api.invoke('asset:sheet', { assetId: p.asset.id, kind: p.kind })
      setSheet(r)
      // sensible starting crops: the sheet split evenly into its cells
      const { cols, rows } = r.layout
      const cw = Math.floor(r.width / cols), ch = Math.floor(r.height / rows)
      setRects(r.layout.roles.map((_, i) => ({ x: (i % cols) * cw, y: Math.floor(i / cols) * ch, w: cw, h: ch })))
    } catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
    finally { setBusy(false) }
  }
  const approve = async (i: number) => {
    if (!sheet) return
    const role = sheet.layout.roles[i]
    try {
      await api.invoke('lib:image:fromFile', { assetId: p.asset.id, role, label: sheet.layout.labels[i], source: 'library', rel: sheet.file, crop: rects[i] })
      setDone((d) => ({ ...d, [i]: true })); bumpSetups()
    } catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
  }
  return (
    <Modal title={p.kind === 'turnaround' ? 'Turnaround sheet' : 'Expression sheet'} wide onClose={p.onClose} actions={<Btn className="primary" onClick={p.onClose}>Close</Btn>}>
      <div data-testid="sheet-dialog" className="col">
        {!sheet ? (
          <>
            <div>Generates one image with every view of {p.asset.name}, using the fixed traits{p.asset.images.length ? ' and an existing view as a reference' : ''}. You then crop and approve each view into its slot.</div>
            <Btn className="primary" disabledReason={busy ? 'Generating…' : undefined} onClick={() => void run()}>{busy ? 'Generating…' : 'Generate sheet'}</Btn>
          </>
        ) : (
          <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
            <div className="grow"><CropPicker src={libUrl(sheet.file)} value={rects[active] ?? null} onChange={(r) => setRects((all) => all.map((x, i) => (i === active ? r : x)))} label="Generated sheet" /></div>
            <div className="col" style={{ width: 200 }}>
              <div className="lab">Views (cost {usd(sheet.costUsd)})</div>
              {sheet.layout.labels.map((l, i) => (
                <div key={l} className="box row" style={{ padding: 6, gap: 6, borderColor: i === active ? 'var(--accent)' : undefined }}>
                  <button type="button" className="m grow" style={{ textAlign: 'left' }} onClick={() => setActive(i)}>{l}{done[i] ? ' ✓' : ''}</button>
                  <Btn small className={done[i] ? '' : 'primary'} ariaLabel={`Approve ${l}`} onClick={() => void approve(i)}>{done[i] ? 'Redo' : 'Approve'}</Btn>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

function ExtractDialog(p: { asset: Asset; onClose: () => void }) {
  const doc = useApp((s) => s.doc)
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)
  const toast = useApp((s) => s.toast)
  const kind = p.asset.type === 'clothing' ? 'clothing' : 'equipment'
  const role = SLOTS[p.asset.type][0].role
  const go = async () => {
    if (!doc) return
    setBusy(true)
    try {
      const r = await api.invoke('asset:extract', { assetId: p.asset.id, role, kind, hint, documentId: doc.id, selection: selection.isEmpty() ? undefined : selection.toTransfer() })
      bumpSetups(); toast({ kind: 'info', text: `Extracted into “${p.asset.name}” (${usd(r.costUsd)}).` }); p.onClose()
    } catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }); setBusy(false) }
  }
  return (
    <Modal title={`Extract ${kind === 'clothing' ? 'a garment' : 'an item'}`} onClose={p.onClose} actions={<><Btn onClick={p.onClose}>Cancel</Btn><Btn className="primary" disabledReason={!doc ? 'Open an image in the Editor first.' : busy ? 'Working…' : undefined} onClick={() => void go()}>Extract</Btn></>}>
      <div>Takes {selection.isEmpty() ? 'the whole current image' : 'the selected area of the current image'} and extracts the {kind === 'clothing' ? 'garment' : 'item'} onto a transparent background.</div>
      <label className="lab" htmlFor="ex-hint">What to extract (optional)</label>
      <input id="ex-hint" data-autofocus value={hint} onChange={(e) => setHint(e.target.value)} placeholder={kind === 'clothing' ? 'the brown leather coat' : 'the ash spear'} />
    </Modal>
  )
}

function Slot(p: { asset: Asset; role: string; label: string; onView: (src: string, title: string) => void; onCrop: (s: { rel: string; source: 'library'; role: string; label: string }) => void }) {
  const img = p.asset.images.find((i) => i.role === p.role)
  const toast = useApp((s) => s.toast)
  const set = async (data: ArrayBuffer) => { try { await api.invoke('lib:image:set', { assetId: p.asset.id, role: p.role, label: p.label, data }); bumpSetups() } catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) } }
  const choose = async () => { const [path] = await api.invoke('lib:pick', {}); if (path) { await api.invoke('lib:image:fromFile', { assetId: p.asset.id, role: p.role, label: p.label, source: 'path', rel: path }); bumpSetups() } }
  return (
    <div className="col" style={{ gap: 4 }} data-testid="slot" data-role={p.role}
      onDragOver={(e) => e.preventDefault()}
      onDrop={async (e) => { e.preventDefault(); e.stopPropagation(); const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/')); if (f) await set(await f.arrayBuffer()) }}>
      <button type="button" className="box" style={{ height: 110, padding: 0, overflow: 'hidden', background: 'repeating-linear-gradient(135deg,#252a34 0 10px,#2a303b 10px 20px)' }} aria-label={img ? `View ${p.label} full size` : `Empty slot ${p.label}`}
        title={img ? 'Open full size' : 'Drop an image here or use Choose'} onClick={() => img ? p.onView(libUrl(img.file), `${p.asset.name}, ${p.label}`) : void choose()}>
        {img ? <img src={libUrl(img.file)} alt={p.label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span className="muted">{p.label}</span>}
      </button>
      <div className="col" style={{ gap: 4 }}>
        <span className="lab">{p.label}</span>
        <span className="row" style={{ gap: 4 }}>
          <Btn small ariaLabel={`Choose image for ${p.label}`} title={img ? 'Replace this view' : 'Choose an image'} onClick={() => void choose()}>{img ? '↻' : '+'}</Btn>
          <Btn small ariaLabel={`Crop ${p.label}`} title="Crop this view" disabledReason={img ? undefined : 'Add an image first.'} onClick={() => img && p.onCrop({ rel: img.file, source: 'library', role: p.role, label: p.label })}>✂</Btn>
          <Btn small ariaLabel={`Remove ${p.label}`} title="Remove this view" disabledReason={img ? undefined : 'This slot is empty.'} onClick={() => img && void api.invoke('lib:image:remove', { imageId: img.id }).then(bumpSetups)}>×</Btn>
        </span>
      </div>
    </div>
  )
}

function Detail(p: { asset: Asset; all: Asset[]; onDeleted: () => void }) {
  const { asset: a } = p
  const [name, setName] = useState(a.name)
  const [traits, setTraits] = useState(a.traits)
  const [never, setNever] = useState(a.neverChange)
  const [viewer, setViewer] = useState<{ src: string; title: string } | null>(null)
  const [crop, setCrop] = useState<{ rel: string; source: 'library'; role: string; label: string } | null>(null)
  const [sheet, setSheet] = useState<'turnaround' | 'expressions' | null>(null)
  const [extract, setExtract] = useState(false)
  const [extra, setExtra] = useState('')
  const { ask, toast, setForm, form, setView } = useApp()
  // Adopt values from the database, but never overwrite text the user is in the middle of typing.
  const synced = useRef({ id: a.id, name: a.name, traits: a.traits, never: a.neverChange })
  useEffect(() => {
    const prev = synced.current
    if (prev.id !== a.id) { setName(a.name); setTraits(a.traits); setNever(a.neverChange) }
    else {
      setName((c) => (c === prev.name ? a.name : c)); setTraits((c) => (c === prev.traits ? a.traits : c)); setNever((c) => (c === prev.never ? a.neverChange : c))
    }
    synced.current = { id: a.id, name: a.name, traits: a.traits, never: a.neverChange }
  }, [a.id, a.version, a.name, a.traits, a.neverChange])
  const save = async (patch: Parameters<typeof api.invoke<'lib:asset:update'>>[1]['patch']) => { await api.invoke('lib:asset:update', { id: a.id, patch }); bumpSetups() }
  const clothing = p.all.filter((x) => x.type === 'clothing'), equipment = p.all.filter((x) => x.type === 'equipment')
  const slots = slotsFor(a)

  const useInScene = () => {
    if (a.type === 'character') {
      setForm({ cast: { ...form.cast, members: [...form.cast.members, { id: crypto.randomUUID(), assetId: a.id, assetVersion: a.version, name: a.name, outfitId: a.extras.outfitId, equipmentIds: a.extras.equipmentIds ?? [], action: '' }] } })
      toast({ kind: 'info', text: `${a.name} added to the cast.` })
    } else if (a.type === 'background') { setForm({ bgAssetId: a.id }); toast({ kind: 'info', text: `${a.name} is now the background plate.` }) }
    else if (a.type === 'style') {
      setForm({ styleRefs: a.images.map((i) => `l:${i.file}`) , ...(a.extras.paragraph && !useApp.getState().doc?.styleLocked ? { fields: { ...form.fields, style: a.extras.paragraph } } : {}) })
      toast({ kind: 'info', text: `Style “${a.name}” set on the prompt.` })
    }
    setView('editor')
  }

  return (
    <aside className="col" style={{ width: 480, flex: 'none', padding: 20, borderLeft: '1px solid var(--border)', overflowY: 'auto', overflowX: 'hidden', gap: 12 }} data-testid="asset-detail">
      <input aria-label="Asset name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== a.name && void save({ name: name.trim() })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} style={{ fontSize: 20, fontWeight: 600, background: 'none', border: '1px solid transparent' }} />
      <div className="muted" data-testid="asset-version">{viewsLabel(a)}</div>
      <div className="lab">Approved reference views</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))', gap: 8 }}>
        {slots.map((s) => <Slot key={s.role} asset={a} role={s.role} label={s.label} onView={(src, title) => setViewer({ src, title })} onCrop={setCrop} />)}
      </div>
      <div className="row">
        <input aria-label="Name for an extra view" placeholder="Extra view name (e.g. Running)" value={extra} onChange={(e) => setExtra(e.target.value)} style={{ flex: 1 }} />
        <Btn disabledReason={extra.trim() ? undefined : 'Type a name for the new view.'} onClick={async () => {
          const [path] = await api.invoke('lib:pick', {})
          if (path) { await api.invoke('lib:image:fromFile', { assetId: a.id, role: `view_${extra.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, label: extra.trim(), source: 'path', rel: path }); setExtra(''); bumpSetups() }
        }}>Add view</Btn>
      </div>
      {a.type === 'character' && (
        <div className="row">
          <Btn style={{ flex: 1 }} onClick={() => setSheet('turnaround')}>Generate turnaround</Btn>
          <Btn style={{ flex: 1 }} onClick={() => setSheet('expressions')}>Generate expressions</Btn>
        </div>
      )}
      {(a.type === 'clothing' || a.type === 'equipment') && <Btn onClick={() => setExtract(true)}>Extract from the current image…</Btn>}
      <label className="lab" htmlFor="asset-traits">{a.type === 'style' ? 'Style paragraph (sent word for word)' : 'Fixed traits (sent word for word)'}</label>
      <textarea id="asset-traits" value={a.type === 'style' ? (a.extras.paragraph ?? '') : traits} style={{ height: 110 }}
        onChange={(e) => (a.type === 'style' ? void save({ extras: { paragraph: e.target.value } }) : setTraits(e.target.value))}
        onBlur={() => a.type !== 'style' && traits !== a.traits && void save({ traits })} />
      {a.type !== 'style' && (
        <>
          <label className="lab" htmlFor="asset-never">Never change</label>
          <textarea id="asset-never" value={never} style={{ height: 56 }} onChange={(e) => setNever(e.target.value)} onBlur={() => never !== a.neverChange && void save({ neverChange: never })} />
        </>
      )}
      {a.type === 'clothing' && (<><label className="lab" htmlFor="x-mat">Materials</label><input id="x-mat" defaultValue={a.extras.materials ?? ''} onBlur={(e) => void save({ extras: { materials: e.target.value } })} /><label className="lab" htmlFor="x-col">Colours</label><input id="x-col" defaultValue={a.extras.colours ?? ''} onBlur={(e) => void save({ extras: { colours: e.target.value } })} /></>)}
      {a.type === 'equipment' && (<><label className="lab" htmlFor="x-pl">Which hand or where it is worn</label><input id="x-pl" defaultValue={a.extras.placement ?? ''} onBlur={(e) => void save({ extras: { placement: e.target.value } })} /><label className="lab" htmlFor="x-sc">Scale note</label><input id="x-sc" defaultValue={a.extras.scale ?? ''} onBlur={(e) => void save({ extras: { scale: e.target.value } })} /></>)}
      {a.type === 'character' && (
        <>
          <div className="lab">Default outfit and equipment</div>
          <select aria-label="Default outfit" value={a.extras.outfitId ?? ''} onChange={(e) => void save({ extras: { outfitId: e.target.value || undefined } })}>
            <option value="">No default outfit</option>{clothing.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {equipment.length === 0 && <span className="muted">No equipment in the library yet.</span>}
            {equipment.map((q) => (
              <label key={q.id} className="row"><input type="checkbox" checked={a.extras.equipmentIds?.includes(q.id) ?? false} onChange={(e) => void save({ extras: { equipmentIds: e.target.checked ? [...(a.extras.equipmentIds ?? []), q.id] : (a.extras.equipmentIds ?? []).filter((x) => x !== q.id) } })} /> {q.name}</label>
            ))}
          </div>
        </>
      )}
      <div className="row" style={{ marginTop: 'auto', flexWrap: 'wrap' }}>
        <Btn onClick={async () => { await api.invoke('lib:asset:duplicate', { id: a.id }); bumpSetups() }}>Duplicate</Btn>
        <Btn className="danger" onClick={async () => {
          const usage = await api.invoke('lib:asset:usage', { id: a.id })
          const ok = await ask(`Delete “${a.name}”?`, usage.length ? `It is used in:\n• ${usage.join('\n• ')}\n\nPast images keep their own copy. Setups that use it will report it missing.` : 'Nothing uses it right now. Its files move to the Recycle Bin.', { confirmLabel: 'Delete', danger: true })
          if (ok) { await api.invoke('lib:asset:delete', { id: a.id }); bumpSetups(); p.onDeleted() }
        }}>Delete</Btn>
        {(a.type === 'character' || a.type === 'background' || a.type === 'style') && (
          <Btn className="on" style={{ flex: 1, padding: 12 }} onClick={useInScene}>{a.type === 'character' ? 'Use in scene' : a.type === 'background' ? 'Use as background' : 'Use this style'}</Btn>
        )}
      </div>
      {viewer && <Viewer src={viewer.src} title={viewer.title} onClose={() => setViewer(null)} />}
      {crop && <CropDialog src={libUrl(crop.rel)} rel={crop.rel} source="library" asset={a} role={crop.role} label={crop.label} onClose={() => setCrop(null)} />}
      {sheet && <SheetDialog asset={a} kind={sheet} onClose={() => setSheet(null)} />}
      {extract && <ExtractDialog asset={a} onClose={() => setExtract(false)} />}
    </aside>
  )
}

export function Library() {
  const assets = useAssets()
  const [type, setType] = useState<AssetType>('character')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'name' | 'recent' | 'views'>('name')
  const [sel, setSel] = useState<string | null>(null)
  const { toast } = useApp()
  const list = useMemo(() => {
    const l = assets.filter((a) => a.type === type && `${a.name} ${a.traits}`.toLowerCase().includes(q.toLowerCase()))
    return [...l].sort((x, y) => (sort === 'name' ? x.name.localeCompare(y.name) : sort === 'recent' ? y.updatedAt - x.updatedAt : viewsFilled(y).filled - viewsFilled(x).filled || x.name.localeCompare(y.name)))
  }, [assets, type, q, sort])
  const cur = assets.find((a) => a.id === sel && a.type === type) ?? null
  const create = async () => {
    const n = assets.filter((a) => a.type === type).length + 1
    const a = await api.invoke('lib:asset:create', { type, name: `${TYPE_SINGULAR[type][0].toUpperCase() + TYPE_SINGULAR[type].slice(1)} ${n}` })
    bumpSetups(); setSel(a.id)
  }
  const importImages = async () => {
    const paths = await api.invoke('lib:pick', { multiple: true })
    if (!paths.length) return
    try { const made = await api.invoke('lib:importImages', { type, paths }); bumpSetups(); setSel(made[0]?.id ?? null); toast({ kind: 'info', text: `Imported ${made.length} ${made.length === 1 ? 'image' : 'images'} as new ${TYPE_LABEL[type].toLowerCase()}.` }) }
    catch (e) { toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) }) }
  }
  return (
    <div className="body" style={{ flex: 1, minWidth: 0 }} data-testid="view-library">
      <main className="col" style={{ flex: 1, minWidth: 0, padding: 20, gap: 14, overflow: 'auto' }}>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {ASSET_TYPES.map((t) => <Btn key={t} on={type === t} onClick={() => { setType(t); setSel(null) }}>{TYPE_LABEL[t]}</Btn>)}
          <span style={{ marginLeft: 'auto' }} />
          <Btn onClick={() => void importImages()}>Import images</Btn>
          <Btn onClick={() => void create()}>New {TYPE_SINGULAR[type]}</Btn>
        </div>
        <div className="row">
          <input aria-label="Search library" placeholder={`Search ${TYPE_LABEL[type].toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
          <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as 'name')}>
            <option value="name">Sort by name</option><option value="recent">Recently changed</option><option value="views">Most views first</option>
          </select>
        </div>
        {list.length === 0 && (
          <Empty title={assets.some((a) => a.type === type) ? 'Nothing matches' : `No ${TYPE_LABEL[type].toLowerCase()} yet`} action={assets.some((a) => a.type === type) ? undefined : <Btn className="primary" onClick={() => void create()}>New {TYPE_SINGULAR[type]}</Btn>}>
            {assets.some((a) => a.type === type) ? 'Try clearing the search.' : 'Create one, or import images. The library is shared by every project.'}
          </Empty>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 16 }}>
          {list.map((a) => {
            const im = primaryImage(a)
            return (
              <button key={a.id} type="button" className="box" data-testid="asset-card" style={{ padding: 10, textAlign: 'left', borderColor: a.id === cur?.id ? 'var(--accent)' : undefined }} onClick={() => setSel(a.id)}>
                <div style={{ height: 180, borderRadius: 6, overflow: 'hidden', background: 'repeating-linear-gradient(135deg,#252a34 0 10px,#2a303b 10px 20px)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {im ? <img src={libUrl(im.file)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span className="muted">No image</span>}
                </div>
                <p style={{ margin: '8px 0 0' }}><strong>{a.name}</strong><br /><span className="muted">{viewsLabel(a)}</span></p>
              </button>
            )
          })}
        </div>
      </main>
      {cur && <Detail asset={cur} all={assets} onDeleted={() => setSel(null)} />}
    </div>
  )
}
