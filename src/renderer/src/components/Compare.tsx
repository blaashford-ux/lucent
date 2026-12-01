import { useEffect, useMemo, useRef, useState } from 'react'
import type { DocumentData, Layer } from '@core/types'
import { useApp, type JobView } from '../store'
import { loadImage } from '../engine/images'
import { Btn } from './ui'

export interface Version {
  id: string
  label: string
  layers: Layer[]
  /** Layers whose files are drawn at their natural size (generation patches). */
  size: { w: number; h: number }
  /** A single reference image, scaled to fit the canvas instead of drawn at natural size. */
  fit?: boolean
}

/** Every full-image state worth comparing: the original, the current image, and each generation result on top of what it edited. */
export function buildVersions(doc: DocumentData, jobs: Record<string, JobView>): Version[] {
  const size = { w: doc.width, h: doc.height }
  const out: Version[] = [
    { id: 'current', label: 'Current image', layers: doc.layers, size },
    ...(doc.layers.length ? [{ id: 'original', label: 'Original (bottom layer)', layers: doc.layers.slice(0, 1), size }] : [])
  ]
  const gens = Object.values(jobs).filter((j) => j.documentId === doc.id && j.status === 'done' && j.files.length).sort((a, b) => a.createdAt - b.createdAt)
  gens.forEach((g, n) => {
    const r = g.request as { baseLayers?: Layer[]; placement?: { x: number; y: number }; expandResult?: { w: number; h: number; ox: number; oy: number } }
    const er = g.mode === 'outpaint' ? r.expandResult : undefined
    const base = (r.baseLayers ?? []).map((l) => (er ? { ...l, x: l.x + er.ox, y: l.y + er.oy } : l))
    // scene passes: the references each request used, so a result can be flipped against them
    const sc = (g.request as { scene?: { refs: { key: string; label: string }[] } }).scene
    sc?.refs.forEach((r, i) => {
      if (!r.key.startsWith('p:')) return
      out.push({ id: `${g.id}:ref:${i}`, label: `v${n + 1} reference: ${r.label}`, size, fit: true, layers: [{ id: `${g.id}-ref-${i}`, name: r.label, file: r.key.slice(2), visible: true, opacity: 1, x: 0, y: 0, width: 0, height: 0 }] })
    })
    g.files.forEach((f, i) => {
      out.push({
        id: `${g.id}:${i}`,
        label: `v${n + 1} ${g.mode}${g.files.length > 1 ? ` · variant ${i + 1}` : ''}`,
        size: er ? { w: er.w, h: er.h } : size,
        layers: [...base, { id: `${g.id}-${i}`, name: 'result', file: f, visible: true, opacity: 1, x: g.mode === 'new' ? 0 : (r.placement?.x ?? 0), y: g.mode === 'new' ? 0 : (r.placement?.y ?? 0), width: 0, height: 0 }]
      })
    })
  })
  return out
}

/** Flatten a version onto a canvas of the document size. */
export async function renderVersion(v: Version): Promise<HTMLCanvasElement> {
  const c = document.createElement('canvas')
  c.width = v.size.w
  c.height = v.size.h
  const g = c.getContext('2d')!
  for (const l of v.layers) {
    if (!l.visible) continue
    const img = await loadImage(l.file)
    g.globalAlpha = l.opacity
    if (v.fit) {
      const k = Math.min(v.size.w / img.naturalWidth, v.size.h / img.naturalHeight)
      const w = img.naturalWidth * k, h = img.naturalHeight * k
      g.fillStyle = '#15171c'
      g.fillRect(0, 0, v.size.w, v.size.h)
      g.drawImage(img, (v.size.w - w) / 2, (v.size.h - h) / 2, w, h)
    } else g.drawImage(img, l.x, l.y, l.width || img.naturalWidth, l.height || img.naturalHeight)
  }
  return c
}

function Pane(p: { canvas: HTMLCanvasElement | null; zoom: number; pan: { x: number; y: number } }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = host.current
    if (!h) return
    h.replaceChildren()
    if (!p.canvas) return
    const cv = p.canvas
    cv.style.cssText = `position:absolute;left:0;top:0;width:${cv.width}px;height:${cv.height}px;transform-origin:0 0;transform:translate(${p.pan.x}px,${p.pan.y}px) scale(${p.zoom});image-rendering:${p.zoom >= 2 ? 'pixelated' : 'auto'}`
    h.appendChild(cv)
  })
  return <div ref={host} style={{ position: 'absolute', inset: 0, overflow: 'hidden' }} />
}

/** Slider or side-by-side comparison of any two versions, with shared zoom and pan (C6). */
export function CompareView() {
  const { compare, setCompare, doc, jobs } = useApp()
  const versions = useMemo(() => (doc ? buildVersions(doc, jobs) : []), [doc, jobs])
  const [ca, setCa] = useState<HTMLCanvasElement | null>(null)
  const [cb, setCb] = useState<HTMLCanvasElement | null>(null)
  const [view, setView] = useState({ zoom: 1, pan: { x: 0, y: 0 } })
  const [split, setSplit] = useState(50)
  const box = useRef<HTMLDivElement>(null)
  const find = (id: string) => versions.find((v) => v.id === id)

  useEffect(() => {
    let alive = true
    const a = find(compare.a), b = find(compare.b)
    void Promise.all([a ? renderVersion(a) : null, b ? renderVersion(b) : null]).then(([x, y]) => { if (alive) { setCa(x); setCb(y) } })
    return () => { alive = false }
  }, [compare.a, compare.b, versions.length])

  const fit = () => {
    const el = box.current
    if (!el || !doc) return
    const w = compare.mode === 'side' ? el.clientWidth / 2 : el.clientWidth
    const z = Math.min((w - 20) / doc.width, (el.clientHeight - 20) / doc.height)
    setView({ zoom: z, pan: { x: (w - doc.width * z) / 2, y: (el.clientHeight - doc.height * z) / 2 } })
  }
  useEffect(fit, [compare.mode, doc?.id, ca, cb])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const paneW = compare.mode === 'side' ? r.width / 2 : r.width
      const px = (e.clientX - r.left) % paneW, py = e.clientY - r.top
      setView((v) => {
        const nz = Math.min(32, Math.max(0.02, v.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)))
        const wx = (px - v.pan.x) / v.zoom, wy = (py - v.pan.y) / v.zoom
        return { zoom: nz, pan: { x: px - wx * nz, y: py - wy * nz } }
      })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [compare.mode, compare.open])

  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const sliderDrag = useRef(false)
  if (!compare.open || !doc) return null
  const sel = (value: string, on: (v: string) => void, label: string) => (
    <select aria-label={label} value={value} onChange={(e) => on(e.target.value)}>
      {versions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
    </select>
  )
  return (
    <div className="compare" data-testid="compare" style={{ position: 'absolute', inset: 0, background: 'var(--bg-deep)', zIndex: 20, display: 'flex', flexDirection: 'column' }}>
      <div className="row" style={{ padding: 8, gap: 8, borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
        <strong>Compare</strong>
        {sel(compare.a, (v) => setCompare({ a: v }), 'Left version')}
        <span className="muted">with</span>
        {sel(compare.b, (v) => setCompare({ b: v }), 'Right version')}
        <Btn small on={compare.mode === 'slider'} onClick={() => setCompare({ mode: 'slider' })}>Slider</Btn>
        <Btn small on={compare.mode === 'side'} onClick={() => setCompare({ mode: 'side' })}>Side by side</Btn>
        <Btn small onClick={fit}>Fit</Btn>
        <span style={{ marginLeft: 'auto' }} />
        <Btn small className="primary" onClick={() => setCompare({ open: false })}>Close</Btn>
      </div>
      <div ref={box} style={{ flex: 1, position: 'relative', overflow: 'hidden', cursor: 'grab', touchAction: 'none' }}
        onPointerDown={(e) => { if (sliderDrag.current) return; dragRef.current = { x: e.clientX, y: e.clientY, px: view.pan.x, py: view.pan.y }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) }}
        onPointerMove={(e) => {
          if (sliderDrag.current) { const r = box.current!.getBoundingClientRect(); setSplit(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100))); return }
          const d = dragRef.current
          if (d) setView((v) => ({ ...v, pan: { x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y } }))
        }}
        onPointerUp={() => { dragRef.current = null; sliderDrag.current = false }}>
        {compare.mode === 'slider' ? (
          <>
            <div style={{ position: 'absolute', inset: 0 }}><Pane canvas={cb} zoom={view.zoom} pan={view.pan} /></div>
            <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - split}% 0 0)` }}><Pane canvas={ca} zoom={view.zoom} pan={view.pan} /></div>
            <div role="slider" aria-label="Comparison divider" aria-valuenow={Math.round(split)} tabIndex={0} data-testid="compare-divider"
              style={{ position: 'absolute', top: 0, bottom: 0, left: `${split}%`, width: 14, marginLeft: -7, cursor: 'col-resize', display: 'flex', justifyContent: 'center' }}
              onPointerDown={(e) => { e.stopPropagation(); sliderDrag.current = true; (e.currentTarget.parentElement as HTMLElement).setPointerCapture(e.pointerId) }}
              onKeyDown={(e) => { if (e.key === 'ArrowLeft') setSplit((s) => Math.max(0, s - 2)); if (e.key === 'ArrowRight') setSplit((s) => Math.min(100, s + 2)); e.stopPropagation() }}>
              <div style={{ width: 2, background: 'var(--accent)' }} />
            </div>
          </>
        ) : (
          <div style={{ position: 'absolute', inset: 0, display: 'flex' }}>
            <div style={{ flex: 1, position: 'relative', borderRight: '1px solid var(--border-strong)' }}><Pane canvas={ca} zoom={view.zoom} pan={view.pan} /></div>
            <div style={{ flex: 1, position: 'relative' }}><Pane canvas={cb} zoom={view.zoom} pan={view.pan} /></div>
          </div>
        )}
      </div>
    </div>
  )
}
