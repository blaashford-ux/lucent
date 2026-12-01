import { useEffect, useMemo, useState } from 'react'
import { buildRequest } from '@core/request'
import { findModel, formatUsd } from '@core/cost'
import { describeRequest } from '@providers/openai/body'
import type { BackgroundMode, Complexity, GenParams, Moderation, OutputFormat, Quality } from '@core/types'
import { api } from '../api'
import { useApp } from '../store'
import { Btn, Modal, NumberField } from './ui'

const sel = (id: string, label: string, value: string, opts: [string, string, string?][], on: (v: string) => void) => (
  <label className="col" style={{ gap: 2 }} key={id}>
    <span className="lab">{label}</span>
    <select aria-label={label} value={value} onChange={(e) => on(e.target.value)}>
      {opts.map(([v, l, disabled]) => <option key={v} value={v} disabled={!!disabled} title={disabled}>{l}{disabled ? ` (${disabled})` : ''}</option>)}
    </select>
  </label>
)

export function AdvancedDialog() {
  const close = () => useApp.getState().openDialog(null)
  const { form, config, doc, setParams, estimate } = useApp()
  const p = form.params
  const caps = findModel(config, p.model)
  const style = doc?.styleLocked ? doc.style : form.fields.style
  const built = useMemo(
    () => buildRequest({ fields: form.fields, keeps: form.keeps, style, isEdit: form.mode !== 'new', params: p, width: form.width, height: form.height }),
    [form, style, p]
  )
  const exact = describeRequest({ kind: form.mode === 'new' ? 'generate' : 'edit', ...p, prompt: built.prompt, size: built.fit.request })
  const v = (k: string) => (caps.verified[k] === true ? '' : undefined)
  void v
  const note = (k: string) => (caps.verified[k] === true ? undefined : caps.verified[k] === false ? 'a real call failed' : undefined)
  return (
    <Modal title="Advanced settings" onClose={close} wide actions={<Btn className="primary" onClick={close}>Done</Btn>}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 14, alignItems: 'flex-end' }} data-testid="advanced">
        {sel('model', 'Model', p.model, useApp.getState().config.models.map((m) => [m.id, m.label]), (x) => setParams({ model: x }))}
        {sel('quality', 'Quality', p.quality, caps.qualities.map((q) => [q, q, note(q)]), (x) => setParams({ quality: x as Quality }))}
        {caps.complexity && sel('complexity', 'Complexity', p.complexity, [['low', 'low (focused edits)'], ['medium', 'medium'], ['high', 'high (default)']], (x) => setParams({ complexity: x as Complexity }))}
        {sel('background', 'Background', p.background, [['auto', 'auto'], ['opaque', 'opaque'], ['transparent', 'transparent', caps.transparency ? note('transparency') : 'not supported']], (x) => setParams({ background: x as BackgroundMode }))}
        {sel('format', 'Output format', p.outputFormat, [['png', 'png'], ['jpeg', 'jpeg'], ['webp', 'webp'], ['gif', 'gif', !caps.gifSvg ? 'not supported' : form.mode !== 'new' ? 'new images only' : undefined], ['svg', 'svg (new images only)', !caps.gifSvg ? 'not supported' : form.mode !== 'new' ? 'new images only' : undefined]], (x) => setParams({ outputFormat: x as OutputFormat }))}
        {sel('moderation', 'Moderation', p.moderation, [['auto', 'auto'], ['low', 'low (relaxes the filter a little)']], (x) => setParams({ moderation: x as Moderation }))}
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
        <label className="col" style={{ gap: 2 }}><span className="lab">Variants (n)</span><NumberField label="Variants" value={p.n} min={1} max={caps.maxN} onCommit={(n) => setParams({ n })} /></label>
        <label className="col" style={{ gap: 2 }}><span className="lab">Partial images</span><NumberField label="Partial images" value={p.partialImages} min={0} max={caps.maxPartial} onCommit={(n) => setParams({ partialImages: n })} /></label>
        <label className="col" style={{ gap: 2 }} title={p.outputFormat === 'jpeg' || p.outputFormat === 'webp' ? undefined : 'Compression only applies to JPEG and WebP.'}>
          <span className="lab">Compression {p.compression}</span>
          <input type="range" aria-label="Compression" min={0} max={100} value={p.compression} disabled={!(p.outputFormat === 'jpeg' || p.outputFormat === 'webp')} onChange={(e) => setParams({ compression: Number(e.target.value) })} />
        </label>
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
        <label className="col" style={{ gap: 2 }}><span className="lab">Context padding %</span><NumberField label="Context padding percent" value={form.padding} min={0} max={200} onCommit={(n) => useApp.getState().setForm({ padding: n })} /></label>
        <label className="col" style={{ gap: 2 }} title="Largest block of new pixels per outpaint pass"><span className="lab">Outpaint tile</span><NumberField label="Outpaint tile size" value={form.tile} min={256} max={1344} step={64} onCommit={(n) => useApp.getState().setForm({ tile: n })} /></label>
        <label className="row" title="Send a reduced copy of the image as a style reference"><input type="checkbox" checked={form.styleLock} onChange={(e) => useApp.getState().setForm({ styleLock: e.target.checked })} /> Style reference</label>
        <label className="row" title="Match colours at the seam"><input type="checkbox" checked={form.colorMatch} onChange={(e) => useApp.getState().setForm({ colorMatch: e.target.checked })} /> Colour-match the seam</label>
      </div>
      <div>Estimated cost: <strong data-testid="adv-estimate">{formatUsd(estimate())}</strong> <span className="muted">(an estimate; actual cost comes from the response)</span></div>
      <div className="lab">Exact request (no key, no image data)</div>
      <pre className="details" data-testid="exact-request" style={{ maxHeight: 220 }}>{JSON.stringify(exact, null, 2)}</pre>
      <div><Btn small onClick={() => void navigator.clipboard.writeText(JSON.stringify(exact, null, 2))}>Copy request</Btn></div>
    </Modal>
  )
}

export function FirstRunDialog() {
  const appState = useApp((s) => s.appState)
  const [key, setKey] = useState('')
  const [dir, setDir] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [bad, setBad] = useState(false)
  const [mock, setMock] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void api.invoke('app:info', undefined) }, [])
  if (!appState || appState.firstRunDone) return null
  const finish = async () => {
    setBusy(true)
    try {
      if (mock) useApp.setState({ config: await api.invoke('app:setConfig', { provider: 'mock' }) })
      else if (key.trim()) {
        const r = await api.invoke('key:set', { key })
        setMsg(r.message); setBad(!r.ok)
        if (!r.stored) { setBusy(false); return }
      }
      useApp.getState().patchAppState({ firstRunDone: true, ...(dir ? { projectsDir: dir } : {}) })
    } finally { setBusy(false) }
  }
  return (
    <Modal title="Welcome to Lucent" onClose={() => undefined} actions={<Btn className="primary" disabledReason={busy ? 'Working…' : undefined} onClick={finish}>{key.trim() || mock ? 'Continue' : 'Continue without a key'}</Btn>}>
      <div data-testid="first-run">Two quick things before you start.</div>
      <label className="col"><span className="lab">OpenAI API key</span>
        <input type="password" aria-label="API key" placeholder="sk-…" autoComplete="off" spellCheck={false} data-autofocus value={key} disabled={mock} onChange={(e) => setKey(e.target.value)} />
      </label>
      <div className="muted">Lucent checks the key with a free request. It is encrypted on this PC and never shown again. You can add it later in Settings.</div>
      <label className="row"><input type="checkbox" checked={mock} onChange={(e) => setMock(e.target.checked)} /> No key yet? Try it with the offline demo provider (made-up images, no cost)</label>
      <div className="col"><span className="lab">Projects folder</span>
        <div className="row"><input aria-label="Projects folder" readOnly style={{ flex: 1 }} value={dir ?? appState.projectsDir ?? 'Documents\\Lucent (default)'} />
          <Btn onClick={async () => { const f = await api.invoke('dialog:folder', { title: 'Choose a projects folder' }); if (f) setDir(f) }}>Browse…</Btn></div></div>
      {msg && <div className={bad ? 'err' : 'muted'} role="alert">{msg}</div>}
    </Modal>
  )
}

export function ExportDialog() {
  const close = () => useApp.getState().openDialog(null)
  const { doc, appState, patchAppState, toast, ask } = useApp()
  const [name, setName] = useState(doc?.name ?? 'image')
  const [format, setFormat] = useState<'png' | 'jpeg' | 'webp'>((appState?.exportFormat as 'png' | 'jpeg' | 'webp') ?? 'png')
  const [quality, setQuality] = useState(92)
  const [w, setW] = useState(doc?.width ?? 1024)
  const [h, setH] = useState(doc?.height ?? 1024)
  const [lock, setLock] = useState(true)
  const [dpi, setDpi] = useState(doc?.dpi ?? 300)
  const [keepAlpha, setKeepAlpha] = useState(true)
  const [bg, setBg] = useState('#ffffff')
  const [folder, setFolder] = useState(appState?.exportDir ?? '')
  const [err, setErr] = useState('')
  if (!doc) return null
  const srcLayers = doc.layers.filter((l) => l.source)
  const ratio = doc.width / doc.height
  const alphaOk = format !== 'jpeg'
  const go = async () => {
    if (!folder) { setErr('Choose a folder first.'); return }
    const ext = format === 'jpeg' ? 'jpg' : format
    const target = `${folder.replace(/[\\/]$/, '')}${folder.includes('\\') ? '\\' : '/'}${name}.${ext}`
    if (await api.invoke('file:exists', { path: target })) {
      if (!(await ask('Replace the existing file?', `${target} already exists.`, { confirmLabel: 'Replace', danger: true }))) return
    }
    try {
      const r = await api.invoke('export:run', { documentId: doc.id, folder, name, format, quality, width: w, height: h, dpi, background: bg, keepTransparency: keepAlpha && alphaOk })
      patchAppState({ exportDir: folder, exportFormat: format })
      toast({ kind: 'info', text: `Exported to ${r.path}` })
      close()
    } catch (e) { setErr((e as Error).message) }
  }
  return (
    <Modal title="Export" onClose={close} actions={<><Btn onClick={close}>Cancel</Btn><Btn className="primary" onClick={go}>Export</Btn></>}>
      <div className="col" data-testid="export-dialog">
        <label className="lab" htmlFor="ex-name">File name</label>
        <input id="ex-name" data-autofocus value={name} onChange={(e) => setName(e.target.value)} />
        <span className="lab">Folder</span>
        <div className="row"><input aria-label="Folder" readOnly style={{ flex: 1 }} value={folder} placeholder="Choose a folder" />
          <Btn onClick={async () => { const f = await api.invoke('dialog:folder', { title: 'Export folder' }); if (f) setFolder(f) }}>Browse…</Btn></div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 14, alignItems: 'flex-end' }}>
          <label className="col" style={{ gap: 2 }}><span className="lab">Format</span>
            <select aria-label="Format" value={format} onChange={(e) => setFormat(e.target.value as 'png')}><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></label>
          <label className="col" style={{ gap: 2 }}><span className="lab">Quality {quality}</span>
            <input type="range" aria-label="Quality" min={1} max={100} value={quality} disabled={format === 'png'} title={format === 'png' ? 'PNG is lossless' : undefined} onChange={(e) => setQuality(Number(e.target.value))} /></label>
          <label className="col" style={{ gap: 2 }}><span className="lab">DPI</span><NumberField label="DPI" value={dpi} min={1} max={2400} onCommit={setDpi} /></label>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
          <span className="lab">Size</span>
          <NumberField label="Export width" value={w} min={1} max={16384} onCommit={(n) => { setW(n); if (lock) setH(Math.max(1, Math.round(n / ratio))) }} />
          ×
          <NumberField label="Export height" value={h} min={1} max={16384} onCommit={(n) => { setH(n); if (lock) setW(Math.max(1, Math.round(n * ratio))) }} />
          <label className="row"><input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} /> Lock ratio</label>
        </div>
        <div className="muted">DPI is saved in the file. It does not add detail.</div>
        <div className="row" style={{ gap: 10 }}>
          <label className="row" title={alphaOk ? undefined : 'JPEG cannot store transparency.'}><input type="checkbox" checked={keepAlpha && alphaOk} disabled={!alphaOk} onChange={(e) => setKeepAlpha(e.target.checked)} /> Keep transparency</label>
          {!(keepAlpha && alphaOk) && <label className="row">Fill with <input type="color" aria-label="Fill colour" value={bg} onChange={(e) => setBg(e.target.value)} style={{ width: 48, padding: 1 }} /></label>}
        </div>
        {srcLayers.length > 0 && (
          <div className="box col" style={{ padding: 10 }} data-testid="export-original">
            <div className="lab">Original files</div>
            <div className="muted">These layers came from a vector or animated file. You can export that original as it is.</div>
            {srcLayers.map((l) => (
              <div key={l.id} className="row">
                <span className="grow">{l.name} ({l.source!.split('.').pop()!.toUpperCase()})</span>
                <Btn small disabledReason={folder ? undefined : 'Choose a folder first.'} onClick={async () => {
                  try {
                    const r = await api.invoke('export:original', { documentId: doc.id, layerId: l.id, folder, name: `${name}-${l.name}`.replace(/\s+/g, '-') })
                    toast({ kind: 'info', text: `Exported ${r.path}` })
                  } catch (e) { setErr((e as Error).message) }
                }}>Export original</Btn>
              </div>
            ))}
          </div>
        )}
        {err && <div className="err" role="alert">{err}</div>}
      </div>
    </Modal>
  )
}


/** Resize the canvas without generating anything. Layers move with the anchor; the whole change is one undo step (L2). */
export function CanvasSizeDialog() {
  const close = () => useApp.getState().openDialog(null)
  const doc = useApp((s) => s.doc)
  const [w, setW] = useState(doc?.width ?? 1024)
  const [h, setH] = useState(doc?.height ?? 1024)
  const [ax, setAx] = useState<'left' | 'center' | 'right'>('center')
  const [ay, setAy] = useState<'top' | 'middle' | 'bottom'>('middle')
  if (!doc) return null
  const apply = () => {
    const x = ax === 'left' ? 0 : ax === 'right' ? w - doc.width : Math.floor((w - doc.width) / 2)
    const y = ay === 'top' ? 0 : ay === 'bottom' ? h - doc.height : Math.floor((h - doc.height) / 2)
    useApp.getState().mutateDoc('Canvas size', (d) => {
      d.width = w
      d.height = h
      for (const l of d.layers) { l.x += x; l.y += y }
    })
    close()
  }
  const shrinks = w < doc.width || h < doc.height
  return (
    <Modal title="Canvas size" onClose={close} actions={<><Btn onClick={close}>Cancel</Btn><Btn className="primary" onClick={apply}>Resize canvas</Btn></>}>
      <div className="row" data-testid="canvas-size">
        <label className="lab" htmlFor="cs-w">W</label><NumberField id="cs-w" label="Canvas width" value={w} min={1} max={16384} onCommit={setW} />
        <label className="lab" htmlFor="cs-h">H</label><NumberField id="cs-h" label="Canvas height" value={h} min={1} max={16384} onCommit={setH} />
      </div>
      <div className="lab">Anchor</div>
      <div className="row">{(['left', 'center', 'right'] as const).map((a) => <Btn key={a} small on={ax === a} onClick={() => setAx(a)}>{a[0].toUpperCase() + a.slice(1)}</Btn>)}</div>
      <div className="row">{(['top', 'middle', 'bottom'] as const).map((a) => <Btn key={a} small on={ay === a} onClick={() => setAy(a)}>{a[0].toUpperCase() + a.slice(1)}</Btn>)}</div>
      <div className="muted">{shrinks ? 'Parts of the image outside the new canvas are hidden, not deleted. Undo brings them back.' : 'New area is transparent. Use Outpaint to fill it with generated content.'}</div>
    </Modal>
  )
}
