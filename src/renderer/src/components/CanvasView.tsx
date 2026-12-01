import { useEffect, useMemo, useRef, useState } from 'react'
import { Group, Image as KImage, Layer, Rect, Stage } from 'react-konva'
import type Konva from 'konva'
import { fileUrl } from '../api'
import { useApp } from '../store'
import { Empty } from './ui'

const imageCache = new Map<string, HTMLImageElement>()

export function useImg(rel: string | undefined): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(rel ? (imageCache.get(rel) ?? null) : null)
  useEffect(() => {
    if (!rel) return setImg(null)
    const hit = imageCache.get(rel)
    if (hit) return setImg(hit)
    let alive = true
    const el = new window.Image()
    el.crossOrigin = 'anonymous'
    el.onload = () => {
      imageCache.set(rel, el)
      if (alive) setImg(el)
    }
    el.onerror = () => alive && setImg(null)
    el.src = fileUrl(rel)
    return () => { alive = false }
  }, [rel])
  return img
}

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

function LayerImage({ rel, opacity, w, h, x, y }: { rel: string; opacity: number; w: number; h: number; x: number; y: number }) {
  const img = useImg(rel)
  if (!img) return null
  return <KImage image={img} x={x} y={y} width={w} height={h} opacity={opacity} listening={false} />
}

export function CanvasView() {
  const wrap = useRef<HTMLDivElement>(null)
  const stageRef = useRef<Konva.Stage>(null)
  const { doc, zoom, pan, result, jobs, before, setStage, fitView } = useApp()
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)
  const pattern = useMemo(checker, [])

  // size to container
  useEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setStage(Math.max(100, el.clientWidth), Math.max(100, el.clientHeight)))
    ro.observe(el)
    setStage(Math.max(100, el.clientWidth), Math.max(100, el.clientHeight))
    return () => ro.disconnect()
  }, [setStage])

  // New or opened images fit the window (C3)
  useEffect(() => {
    if (doc) fitView()
  }, [doc?.id, doc?.width, doc?.height, result?.genId, fitView])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target as HTMLElement)?.matches?.('input, textarea, select, button')) { e.preventDefault(); setSpace(true) }
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])

  const gen = result ? jobs[result.genId] : undefined
  const resultFile = gen?.files[result?.index ?? 0]
  const resultImg = useImg(resultFile)

  const fitTarget = (gen?.request as { fit?: { target: { w: number; h: number } } } | undefined)?.fit?.target
  const emptyDoc = !!doc && doc.layers.length === 0
  const dw = emptyDoc && fitTarget ? fitTarget.w : (doc?.width ?? 0)
  const dh = emptyDoc && fitTarget ? fitTarget.h : (doc?.height ?? 0)

  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault()
    const st = stageRef.current!
    const p = st.getPointerPosition()
    if (!p) return
    const dir = e.evt.deltaY < 0 ? 1 : -1
    useApp.getState().setZoom(useApp.getState().zoom * (dir > 0 ? 1.1 : 1 / 1.1), p) // zoom toward cursor (C1)
  }

  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const onDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button === 1 || (e.evt.button === 0 && space)) {
      e.evt.preventDefault()
      drag.current = { x: e.evt.clientX, y: e.evt.clientY, px: pan.x, py: pan.y }
      setPanning(true)
    }
  }
  const onMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const d = drag.current
    if (!d) return
    useApp.getState().setPan({ x: d.px + e.evt.clientX - d.x, y: d.py + e.evt.clientY - d.y })
  }
  const end = () => { drag.current = null; setPanning(false) }

  const stage = useApp((s) => s.stage)
  const topLayerIdx = doc ? doc.layers.length - 1 : -1
  const showResult = !!result && !before && resultImg
  return (
    <div className="stagewrap" ref={wrap} tabIndex={0} aria-label="Canvas" data-testid="canvas" style={{ cursor: panning ? 'grabbing' : space ? 'grab' : 'default' }}>
      {doc && (dw > 0 || emptyDoc) && (
        <Stage ref={stageRef} width={stage.w} height={stage.h} onWheel={onWheel} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={end} onMouseLeave={end}>
          <Layer imageSmoothingEnabled={zoom < 2}>
            <Group x={pan.x} y={pan.y} scaleX={zoom} scaleY={zoom}>
              <Rect width={dw} height={dh} fillPatternImage={pattern as unknown as HTMLImageElement} fillPatternScale={{ x: 1 / zoom, y: 1 / zoom }} listening={false} />
              {doc.layers.map((l, i) =>
                l.visible && !(before && !result && i === topLayerIdx) ? (
                  <LayerImage key={l.id} rel={l.file} opacity={l.opacity} w={l.width} h={l.height} x={l.x} y={l.y} />
                ) : null
              )}
              {showResult && resultImg && <KImage image={resultImg} x={0} y={0} width={resultImg.naturalWidth} height={resultImg.naturalHeight} listening={false} />}
              <Rect width={dw} height={dh} stroke="#3d4452" strokeWidth={1 / zoom} listening={false} />
            </Group>
          </Layer>
        </Stage>
      )}
      {!doc && (
        <Empty title="No image open">
          Create a new image (Ctrl+N), open one (Ctrl+O), or drop an image file here.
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
