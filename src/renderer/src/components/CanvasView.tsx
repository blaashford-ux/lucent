import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Group, Image as KImage, Layer, Rect, Stage } from 'react-konva'
import type Konva from 'konva'
import { api } from '../api'
import { loadImage, useImg, useMissingFiles } from '../engine/images'
import { restore, useRestoreFrame } from '../engine/restore'
import { useShallow } from 'zustand/react/shallow'
import { outpaintView, useApp } from '../store'
import { placeOriginal } from '@core/outpaint'
import { useTools } from '../tools'
import { selection, useSelectionVersion } from '../engine/selection'
import { markup, useMarkupVersion } from '../engine/markup'
import { preview } from '../engine/preview'
import type { Combine } from '@core/mask'
import { Btn, Empty } from './ui'
import { byId } from '../commands'

function checker(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = c.height = 16
  const g = c.getContext('2d')!
  g.fillStyle = '#2b2f38'
  g.fillRect(0, 0, 16, 16)
  g.fillStyle = '#353a45'
  g.fillRect(0, 0, 8, 8)
  g.fillRect(8, 8, 8, 8)
  return c
}

/** Offset of a layer being dragged with the Move tool, as a primitive so only that layer re-renders. */
function useMoveOffset(id: string): [number, number] {
  const key = useSyncExternalStore(preview.subscribe, () => {
    const m = preview.get().moveDelta
    return m && m.id === id ? `${m.dx},${m.dy}` : '0,0'
  })
  const [dx, dy] = key.split(',').map(Number)
  return [dx, dy]
}

function LayerImage({ id, rel, opacity, w, h, x, y }: { id: string; rel: string; opacity: number; w: number; h: number; x: number; y: number }) {
  const loaded = useImg(rel)
  const frame = useRestoreFrame(id)
  const [dx, dy] = useMoveOffset(id)
  const ref = useRef<Konva.Image>(null)
  useEffect(() => { ref.current?.getLayer()?.batchDraw() })
  const img = frame ?? loaded
  if (!img) return null
  return <KImage ref={ref} image={img} x={x + dx} y={y + dy} width={w} height={h} opacity={opacity} listening={false} />
}

/** Flattened visible layers at document resolution, for flood select. Cached per layer signature. */
let flatCache: { key: string; data: ImageData } | null = null
async function flatPixels(): Promise<ImageData | null> {
  const doc = useApp.getState().doc
  if (!doc) return null
  const key = doc.id + doc.layers.map((l) => `${l.file}:${l.visible}:${l.opacity}:${l.x}:${l.y}`).join('|')
  if (flatCache?.key === key) return flatCache.data
  const c = document.createElement('canvas')
  c.width = doc.width
  c.height = doc.height
  const g = c.getContext('2d', { willReadFrequently: true })!
  for (const l of doc.layers) {
    if (!l.visible) continue
    g.globalAlpha = l.opacity
    g.drawImage(await loadImage(l.file), l.x, l.y, l.width, l.height)
  }
  const data = g.getImageData(0, 0, doc.width, doc.height)
  flatCache = { key, data }
  return data
}

const SELECT_TOOLS = ['brush', 'eraser', 'rect', 'lasso', 'polygon', 'fill', 'restore']

/** Selection and markup canvases are plain DOM canvases moved with CSS transforms, so painting only touches dirty pixels. */
function OverlayHost() {
  const host = useRef<HTMLDivElement>(null)
  const { zoom, pan, doc } = useApp()
  useSelectionVersion()
  useMarkupVersion()
  const tool = useTools((s) => s.tool)
  const formMode = useApp((s) => s.form.mode)
  useEffect(() => {
    const h = host.current
    if (!h || !doc) return
    const style = (cv: HTMLCanvasElement, z: number) => {
      const dw = doc.width, dh = doc.height
      cv.style.position = 'absolute'
      cv.style.left = '0'
      cv.style.top = '0'
      cv.style.width = `${dw}px`
      cv.style.height = `${dh}px`
      cv.style.transformOrigin = '0 0'
      cv.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
      cv.style.imageRendering = zoom >= 2 ? 'pixelated' : 'auto'
      cv.style.pointerEvents = 'none'
      cv.style.zIndex = String(z)
    }
    const want: HTMLCanvasElement[] = []
    if (selection.docId === doc.id && selection.overlay.width > 1) { style(selection.overlay, 1); want.push(selection.overlay) }
    const showMarkup = markup.docId === doc.id && markup.canvas.width > 1 && (tool === 'markup' || formMode === 'markup')
    if (showMarkup) { style(markup.canvas, 2); want.push(markup.canvas) }
    for (const child of [...h.children]) if (!want.includes(child as HTMLCanvasElement)) h.removeChild(child)
    for (const cv of want) if (cv.parentElement !== h) h.appendChild(cv)
  })
  return <div ref={host} data-testid="overlay-host" style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }} />
}

/** Vector overlays: selection bounds and shapes being drawn. Cheap, so SVG. */
function ShapesSvg() {
  const { zoom, pan, doc } = useApp()
  const ovA = useApp(useShallow((s) => { const v = outpaintView(s); return v && !s.result ? [v.w, v.h, v.ox, v.oy] : null }))
  const docW = doc?.width ?? 0, docH = doc?.height ?? 0
  useSelectionVersion()
  const shape = useSyncExternalStore(preview.subscribe, () => preview.get().shape)
  const b = selection.bounds()
  const stroke = 1.5 / zoom
  const dash = `${6 / zoom} ${4 / zoom}`
  if (!doc) return null
  const pts = shape?.pts ?? []
  const poly = pts.map((p) => `${p.x},${p.y}`).join(' ')
  const last = pts.at(-1)
  return (
    <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 3 }} data-testid="shapes">
      <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
        {ovA && (
          <>
            <rect x={0} y={0} width={ovA[0]} height={ovA[1]} fill="rgba(127,180,255,.10)" stroke="#7fb4ff" strokeWidth={2 / zoom} strokeDasharray={dash} />
            <rect x={ovA[2]} y={ovA[3]} width={docW} height={docH} fill="none" stroke="#fff" strokeWidth={stroke} strokeDasharray={dash} opacity={0.7} />
          </>
        )}
        {b && <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="#fff" strokeWidth={stroke} strokeDasharray={dash} opacity={0.8} />}
        {shape?.kind === 'rect' && pts.length > 1 && (
          <rect x={Math.min(pts[0].x, pts[1].x)} y={Math.min(pts[0].y, pts[1].y)} width={Math.abs(pts[1].x - pts[0].x)} height={Math.abs(pts[1].y - pts[0].y)} fill="rgba(255,255,255,.08)" stroke="#fff" strokeWidth={stroke} strokeDasharray={dash} />
        )}
        {shape?.kind === 'lasso' && <polygon points={poly} fill="rgba(255,255,255,.08)" stroke="#fff" strokeWidth={stroke} strokeDasharray={dash} />}
        {shape?.kind === 'polygon' && (
          <>
            <polyline points={poly} fill="none" stroke="#fff" strokeWidth={stroke} strokeDasharray={dash} />
            {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={(i === 0 ? 5 : 3) / zoom} fill={i === 0 ? '#7fb4ff' : '#fff'} />)}
          </>
        )}
        {shape?.kind === 'pen' && <polyline points={poly} fill="none" stroke={markup.color} strokeWidth={markup.width} strokeLinecap="round" strokeLinejoin="round" />}
        {shape?.kind === 'circle' && last && pts.length > 0 && (
          <ellipse cx={(pts[0].x + last.x) / 2} cy={(pts[0].y + last.y) / 2} rx={Math.abs(last.x - pts[0].x) / 2} ry={Math.abs(last.y - pts[0].y) / 2} fill="none" stroke={markup.color} strokeWidth={markup.width} />
        )}
        {shape?.kind === 'arrow' && last && pts.length > 0 && <line x1={pts[0].x} y1={pts[0].y} x2={last.x} y2={last.y} stroke={markup.color} strokeWidth={markup.width} strokeLinecap="round" />}
      </g>
    </svg>
  )
}

/** Brush outline at true size (C5), moved by direct DOM updates so pointer moves never re-render React. */
function CursorRing() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const draw = () => {
      const el = ref.current
      if (!el) return
      const { cursor } = preview.get()
      const t = useTools.getState()
      const s = useApp.getState()
      const on = cursor && (t.tool === 'brush' || t.tool === 'eraser' || t.tool === 'restore') && !s.result
      el.style.display = on ? 'block' : 'none'
      if (!on || !cursor) return
      const d = t.brushSize * s.zoom
      el.style.width = el.style.height = `${d}px`
      el.style.transform = `translate(${cursor.x * s.zoom + s.pan.x - d / 2}px, ${cursor.y * s.zoom + s.pan.y - d / 2}px)`
    }
    draw()
    const u1 = preview.subscribe(draw)
    const u2 = useTools.subscribe(draw)
    const u3 = useApp.subscribe(draw)
    return () => { u1(); u2(); u3() }
  }, [])
  return <div ref={ref} data-testid="brush-cursor" style={{ position: 'absolute', left: 0, top: 0, display: 'none', borderRadius: '50%', border: '1px solid #fff', boxShadow: '0 0 0 1px rgba(0,0,0,.55), inset 0 0 0 1px rgba(0,0,0,.35)', pointerEvents: 'none', zIndex: 4 }} />
}

export function CanvasView() {
  const wrap = useRef<HTMLDivElement>(null)
  const { doc, zoom, pan, result, jobs, before, setStage, fitView } = useApp()
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)
  const pattern = useMemo(checker, [])
  const tool = useTools((s) => s.tool)
  const ovArr = useApp(useShallow((s) => { const v = outpaintView(s); return v ? [v.w, v.h, v.ox, v.oy] : null }))
  const ov = ovArr ? { w: ovArr[0], h: ovArr[1], ox: ovArr[2], oy: ovArr[3] } : null

  useEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setStage(Math.max(100, el.clientWidth), Math.max(100, el.clientHeight)))
    ro.observe(el)
    setStage(Math.max(100, el.clientWidth), Math.max(100, el.clientHeight))
    return () => ro.disconnect()
  }, [setStage])

  // New or opened images fit the window (C3)
  useEffect(() => { if (doc) fitView() }, [doc?.id, doc?.width, doc?.height, result?.genId, ovArr?.[0], ovArr?.[1], fitView])

  // Attach selection and markup to the open image.
  useEffect(() => {
    selection.attach(doc?.id ?? null, doc?.width ?? 1, doc?.height ?? 1)
    markup.attach(doc?.id ?? null, doc?.width ?? 1, doc?.height ?? 1)
  }, [doc?.id, doc?.width, doc?.height])
  const overlayHex = useApp((s) => s.appState?.overlayColor)
  const opacity = useTools((s) => s.overlayOpacity)
  useEffect(() => { if (overlayHex) selection.setColor(overlayHex) }, [overlayHex])
  useEffect(() => { selection.setOpacity(opacity) }, [opacity])
  useEffect(() => { selection.setHistory(useApp.getState().pushHistory); markup.setHistory(useApp.getState().pushHistory) }, [])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target as HTMLElement)?.matches?.('input, textarea, select, button')) { e.preventDefault(); setSpace(true) }
      if (e.key === 'Enter' && preview.get().shape?.kind === 'polygon') finishPolygon()
      if (e.key === 'Escape' && preview.get().shape) { preview.set({ shape: null }); e.stopPropagation() }
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])

  const gen = result ? jobs[result.genId] : undefined
  const resultFile = gen?.files[result?.index ?? 0]
  const resultImg = useImg(resultFile)
  const req = gen?.request as { fit?: { target: { w: number; h: number } }; placement?: { x: number; y: number } } | undefined
  const fitTarget = req?.fit?.target
  const place = req?.placement ?? { x: 0, y: 0 }
  const emptyDoc = !!doc && doc.layers.length === 0
  const dw = ov ? ov.w : emptyDoc && fitTarget ? fitTarget.w : (doc?.width ?? 0)
  const dh = ov ? ov.h : emptyDoc && fitTarget ? fitTarget.h : (doc?.height ?? 0)

  // ---- pointer input
  const toDoc = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect()
    const s = useApp.getState()
    return { x: (e.clientX - r.left - s.pan.x) / s.zoom, y: (e.clientY - r.top - s.pan.y) / s.zoom }
  }
  const drag = useRef<null | { kind: string; [k: string]: unknown }>(null)

  useEffect(() => {
    const el = wrap.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const s = useApp.getState()
      s.setZoom(s.zoom * Math.min(2, Math.max(0.5, Math.exp(-e.deltaY * 0.0012))), { x: e.clientX - r.left, y: e.clientY - r.top }) // toward the cursor, by how far the wheel turned (C1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const combineOf = (e: PointerEvent | React.PointerEvent): Combine => (e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace')

  const onPointerDown = async (e: React.PointerEvent) => {
    const s = useApp.getState()
    const t = useTools.getState()
    if (!s.doc) return
    wrap.current!.focus()
    if (e.button === 1 || (e.button === 0 && space)) {
      e.preventDefault()
      drag.current = { kind: 'pan', x: e.clientX, y: e.clientY, px: s.pan.x, py: s.pan.y }
      setPanning(true)
      wrap.current!.setPointerCapture(e.pointerId)
      return
    }
    if (e.button !== 0 || s.result) return // editing waits while a result is open (G4)
    const p = toDoc(e)
    wrap.current!.setPointerCapture(e.pointerId)
    switch (t.tool) {
      case 'move': {
        if (s.form.mode === 'outpaint' && s.form.expand.custom && s.doc) {
          const cur = placeOriginal(s.doc.width, s.doc.height, s.form.expand)
          drag.current = { kind: 'expandMove', sx: p.x, sy: p.y, cx: cur.x, cy: cur.y }
          break
        }
        const id = s.selectedLayer
        if (id) { drag.current = { kind: 'move', id, sx: p.x, sy: p.y }; preview.set({ moveDelta: { id, dx: 0, dy: 0 } }) }
        break
      }
      case 'brush':
      case 'eraser': {
        if (e.shiftKey) { drag.current = { kind: 'resize', x: e.clientX, size: t.brushSize }; break } // Shift-drag sets brush size (S3)
        const mode = (t.tool === 'eraser') !== e.altKey ? 'subtract' : 'add'
        selection.beginStroke()
        const r = radiusFor(e, t)
        selection.strokeTo(p.x, p.y, p.x, p.y, r, mode)
        drag.current = { kind: 'paint', mode, last: p }
        break
      }
      case 'rect':
        drag.current = { kind: 'rect', mode: combineOf(e) }
        preview.set({ shape: { kind: 'rect', pts: [p, p] } })
        break
      case 'lasso':
        drag.current = { kind: 'lasso', mode: combineOf(e) }
        preview.set({ shape: { kind: 'lasso', pts: [p] } })
        break
      case 'polygon': {
        const cur = preview.get().shape
        if (cur?.kind === 'polygon') {
          const first = cur.pts[0]
          if (cur.pts.length >= 3 && Math.hypot(first.x - p.x, first.y - p.y) < 8 / s.zoom) finishPolygon()
          else preview.set({ shape: { ...cur, pts: [...cur.pts, p] } })
        } else {
          drag.current = { kind: 'polyclick' }
          preview.set({ shape: { kind: 'polygon', pts: [p] } })
          polyMode = combineOf(e)
        }
        break
      }
      case 'fill': {
        const px = await flatPixels()
        if (px) selection.flood(px.data, p.x, p.y, t.tolerance, combineOf(e))
        break
      }
      case 'restore': {
        const why = restore.blocker()
        if (why) { s.toast({ kind: 'info', text: why }); break }
        if (restore.begin()) { drag.current = { kind: 'restore' }; restore.strokeTo(p.x, p.y) }
        break
      }
      case 'markup': {
        const kind = t.markupKind
        drag.current = { kind: 'markup', mk: kind }
        preview.set({ shape: { kind, pts: [p] } })
        break
      }
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const s = useApp.getState()
    const t = useTools.getState()
    const p = toDoc(e)
    preview.set({ cursor: p })
    const d = drag.current
    if (!d) return
    if (d.kind === 'pan') s.setPan({ x: (d.px as number) + e.clientX - (d.x as number), y: (d.py as number) + e.clientY - (d.y as number) })
    else if (d.kind === 'resize') t.setBrushSize((d.size as number) + (e.clientX - (d.x as number)) / s.zoom)
    else if (d.kind === 'paint') {
      const events = (e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) as PointerEvent[]
      for (const ev of events.length ? events : [e.nativeEvent]) {
        const q = toDoc(ev)
        const last = d.last as { x: number; y: number }
        selection.strokeTo(last.x, last.y, q.x, q.y, radiusFor(ev, t), d.mode as 'add' | 'subtract')
        d.last = q
      }
    } else if (d.kind === 'rect') {
      const sh = preview.get().shape!
      preview.set({ shape: { ...sh, pts: [sh.pts[0], p] } })
    } else if (d.kind === 'lasso') {
      const sh = preview.get().shape!
      preview.set({ shape: { ...sh, pts: [...sh.pts, p] } })
    } else if (d.kind === 'markup') {
      const sh = preview.get().shape!
      preview.set({ shape: { ...sh, pts: sh.kind === 'pen' ? [...sh.pts, p] : [sh.pts[0], p] } })
    } else if (d.kind === 'expandMove') {
      s.setForm({ expand: { ...s.form.expand, custom: { x: (d.cx as number) + p.x - (d.sx as number), y: (d.cy as number) + p.y - (d.sy as number) } } })
    } else if (d.kind === 'restore') {
      const events = (e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) as PointerEvent[]
      for (const ev of events.length ? events : [e.nativeEvent]) { const q = toDoc(ev); restore.strokeTo(q.x, q.y) }
    } else if (d.kind === 'move') {
      preview.set({ moveDelta: { id: d.id as string, dx: p.x - (d.sx as number), dy: p.y - (d.sy as number) } })
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    setPanning(false)
    if (!d) return
    const s = useApp.getState()
    if (d.kind === 'restore') void restore.end()
    else if (d.kind === 'paint') selection.endStroke('Paint selection')
    else if (d.kind === 'rect') {
      const sh = preview.get().shape!
      const [a, b] = sh.pts
      preview.set({ shape: null })
      const x0 = Math.round(Math.min(a.x, b.x)), y0 = Math.round(Math.min(a.y, b.y)), x1 = Math.round(Math.max(a.x, b.x)), y1 = Math.round(Math.max(a.y, b.y))
      if (x1 - x0 >= 1 && y1 - y0 >= 1) selection.rect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, d.mode as Combine) // whole pixels, so the size shown is the size selected
    } else if (d.kind === 'lasso') {
      const sh = preview.get().shape!
      preview.set({ shape: null })
      if (sh.pts.length >= 3) selection.shape('Lasso select', sh.pts, d.mode as Combine)
    } else if (d.kind === 'markup') {
      const sh = preview.get().shape!
      preview.set({ shape: null })
      markup.commit(d.mk as 'pen' | 'circle' | 'arrow', sh.pts)
      if (s.form.mode !== 'markup') s.setForm({ mode: 'markup' })
    } else if (d.kind === 'move') {
      const md = preview.get().moveDelta
      preview.set({ moveDelta: null })
      if (md && (Math.abs(md.dx) > 0.5 || Math.abs(md.dy) > 0.5)) s.mutateDoc('Move layer', (doc) => { const l = doc.layers.find((x) => x.id === md.id)!; l.x = Math.round(l.x + md.dx); l.y = Math.round(l.y + md.dy) })
    }
    try { wrap.current!.releasePointerCapture(e.pointerId) } catch { /* not captured */ }
  }

  const onDouble = () => { if (preview.get().shape?.kind === 'polygon') finishPolygon() }

  const stage = useApp((s) => s.stage)
  const missing = useMissingFiles().filter((m) => doc?.layers.some((l) => l.file === m))
  const topLayerIdx = doc ? doc.layers.length - 1 : -1
  const showResult = !!result && !before && resultImg
  const cursor = panning ? 'grabbing' : space ? 'grab' : (tool === 'brush' || tool === 'eraser' || tool === 'restore') ? 'none' : SELECT_TOOLS.includes(tool) || tool === 'markup' ? 'crosshair' : 'default'
  return (
    <div className="stagewrap" ref={wrap} tabIndex={0} aria-label="Canvas" data-testid="canvas" style={{ cursor, touchAction: 'none' }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onPointerLeave={() => preview.set({ cursor: null })} onDoubleClick={onDouble}>
      {doc && (dw > 0 || emptyDoc) && (
        <Stage width={stage.w} height={stage.h} listening={false}>
          <Layer imageSmoothingEnabled={zoom < 2} listening={false}>
            <Group x={pan.x} y={pan.y} scaleX={zoom} scaleY={zoom} clipX={0} clipY={0} clipWidth={dw} clipHeight={dh}>
              <Rect width={dw} height={dh} fillPatternImage={pattern as unknown as HTMLImageElement} fillPatternScale={{ x: 1 / zoom, y: 1 / zoom }} listening={false} />
              {doc.layers.map((l, i) => {
                return l.visible && !(before && !result && i === topLayerIdx) ? (
                  <LayerImage key={l.id} id={l.id} rel={l.file} opacity={l.opacity} w={l.width} h={l.height} x={l.x + (ov?.ox ?? 0)} y={l.y + (ov?.oy ?? 0)} />
                ) : null
              })}
              {showResult && resultImg && <KImage image={resultImg} x={place.x} y={place.y} width={resultImg.naturalWidth} height={resultImg.naturalHeight} listening={false} />}
              <Rect width={dw} height={dh} stroke="#3d4452" strokeWidth={1 / zoom} listening={false} />
            </Group>
          </Layer>
        </Stage>
      )}
      {doc && (dw > 0 || emptyDoc) && <OverlayHost />}
      {doc && <ShapesSvg />}
      <CursorRing />
      {missing.length > 0 && (
        <div className="box" role="alert" data-testid="missing-banner" style={{ position: 'absolute', top: 10, left: 10, right: 10, padding: 10, zIndex: 8, borderColor: 'var(--danger)' }}>
          <strong>Some image files are missing:</strong> {missing.map((m) => m.split('/').pop()).join(', ')}. They were moved or deleted outside Lucent. Restore them into the project folder, or delete the layer.
          <button type="button" style={{ marginLeft: 10 }} onClick={() => void api.invoke('project:reveal', { folder: useApp.getState().project!.folder })}>Show project in Explorer</button>
        </div>
      )}
      {!doc && (
        <Empty title="No image open">
          Create a new image (Ctrl+N), open one (Ctrl+O), or drop an image file here.
          <div style={{ marginTop: 10 }}><Btn className="primary" onClick={() => void byId('file.openImage').run()}>Upload image…</Btn></div>
        </Empty>
      )}
      {doc && emptyDoc && !result && (
        <div className="empty" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          <h3>Empty canvas</h3>
          Describe the image in the Subject box, then press Generate (Ctrl+Enter).
        </div>
      )}
    </div>
  )
}

let polyMode: Combine = 'replace'
function finishPolygon() {
  const sh = preview.get().shape
  preview.set({ shape: null })
  if (sh?.kind === 'polygon' && sh.pts.length >= 3) selection.shape('Polygon select', sh.pts, polyMode)
}

function radiusFor(e: { pointerType?: string; pressure?: number }, t: { brushSize: number; penPressure: boolean }) {
  const base = t.brushSize / 2
  if (e.pointerType === 'pen' && t.penPressure && e.pressure) return Math.max(0.5, base * (0.25 + 0.75 * e.pressure))
  return base
}
