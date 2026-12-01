import { useEffect, useRef, useState } from 'react'
import { NumberField } from './ui'

export interface CropRect { x: number; y: number; w: number; h: number }

/** Drag a rectangle on an image. Coordinates are in image pixels, with numeric fields for fine tuning. */
export function CropPicker(p: { src: string; value: CropRect | null; onChange: (r: CropRect) => void; label?: string }) {
  const img = useRef<HTMLImageElement>(null)
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => setNat(null), [p.src])
  const toImg = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect()
    const k = nat!.w / r.width
    return { x: Math.max(0, Math.min(nat!.w, (e.clientX - r.left) * k)), y: Math.max(0, Math.min(nat!.h, (e.clientY - r.top) * k)) }
  }
  const v = p.value
  const disp = nat && v ? { left: `${(v.x / nat.w) * 100}%`, top: `${(v.y / nat.h) * 100}%`, width: `${(v.w / nat.w) * 100}%`, height: `${(v.h / nat.h) * 100}%` } : null
  return (
    <div className="col" data-testid="crop-picker">
      <div ref={box} style={{ position: 'relative', display: 'inline-block', maxWidth: '100%', touchAction: 'none', cursor: 'crosshair', lineHeight: 0 }}
        onPointerDown={(e) => { if (!nat) return; e.currentTarget.setPointerCapture(e.pointerId); const a = toImg(e); setDrag(a); p.onChange({ x: Math.round(a.x), y: Math.round(a.y), w: 1, h: 1 }) }}
        onPointerMove={(e) => { if (!drag || !nat) return; const b = toImg(e); p.onChange({ x: Math.round(Math.min(drag.x, b.x)), y: Math.round(Math.min(drag.y, b.y)), w: Math.max(1, Math.round(Math.abs(b.x - drag.x))), h: Math.max(1, Math.round(Math.abs(b.y - drag.y))) }) }}
        onPointerUp={() => setDrag(null)}>
        <img ref={img} src={p.src} alt={p.label ?? 'Image to crop'} draggable={false} style={{ maxWidth: '100%', maxHeight: 420, display: 'block' }} onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
        {disp && <div data-testid="crop-rect" style={{ position: 'absolute', ...disp, border: '2px dashed var(--accent)', background: 'rgba(127,180,255,.18)', pointerEvents: 'none' }} />}
      </div>
      {nat && v && (
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <NumberField label="Crop x" value={v.x} min={0} max={nat.w - 1} onCommit={(x) => p.onChange({ ...v, x })} />
          <NumberField label="Crop y" value={v.y} min={0} max={nat.h - 1} onCommit={(y) => p.onChange({ ...v, y })} />
          <NumberField label="Crop width" value={v.w} min={1} max={nat.w} onCommit={(w) => p.onChange({ ...v, w })} />
          <NumberField label="Crop height" value={v.h} min={1} max={nat.h} onCommit={(h) => p.onChange({ ...v, h })} />
          <span className="muted">of {nat.w} × {nat.h}</span>
        </div>
      )}
    </div>
  )
}
